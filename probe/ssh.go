package main

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"time"
)

var sshPQKex = map[string]bool{
	"mlkem768x25519-sha256":              true,
	"sntrup761x25519-sha512":             true,
	"sntrup761x25519-sha512@openssh.com": true,
}

type sshResult struct {
	Banner        string   `json:"banner"`
	KexAlgorithms []string `json:"kexAlgorithms"`
	HostKeyAlgs   []string `json:"hostKeyAlgorithms"`
	PQ            bool     `json:"pq"`
	PQAlgorithms  []string `json:"pqAlgorithms"`
}

// probeSSH exchanges version banners and reads the server's KEXINIT, which lists every
// key-exchange algorithm it supports. We never send our own KEXINIT or authenticate.
func probeSSH(ctx context.Context, _ string, addr netip.Addr, port int) (any, error) {
	d := net.Dialer{Timeout: timeout}
	conn, err := d.DialContext(ctx, "tcp", net.JoinHostPort(addr.String(), strconv.Itoa(port)))
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(timeout))

	if _, err := conn.Write([]byte("SSH-2.0-pqgrade_probe\r\n")); err != nil {
		return nil, err
	}
	br := bufio.NewReader(conn)
	var banner string
	for i := 0; i < 20; i++ { // servers may send other lines before the banner (RFC 4253 §4.2)
		line, err := br.ReadString('\n')
		if err != nil {
			return nil, errors.New("no SSH banner")
		}
		if strings.HasPrefix(line, "SSH-") {
			banner = strings.TrimRight(line, "\r\n")
			break
		}
	}
	if banner == "" {
		return nil, errors.New("not an SSH server")
	}

	var hdr [5]byte
	if _, err := io.ReadFull(br, hdr[:]); err != nil {
		return nil, err
	}
	pktLen := binary.BigEndian.Uint32(hdr[:4])
	if pktLen < 17 || pktLen > 35000 {
		return nil, errors.New("bad SSH packet length")
	}
	pkt := make([]byte, pktLen-1)
	if _, err := io.ReadFull(br, pkt); err != nil {
		return nil, err
	}
	payload := pkt[:len(pkt)-int(hdr[4])]
	if len(payload) < 17 || payload[0] != 20 { // SSH_MSG_KEXINIT
		return nil, errors.New("expected KEXINIT")
	}
	p := payload[17:] // skip msg type + 16-byte cookie
	nameList := func() ([]string, error) {
		if len(p) < 4 {
			return nil, errors.New("truncated KEXINIT")
		}
		n := binary.BigEndian.Uint32(p)
		if uint32(len(p)-4) < n {
			return nil, errors.New("truncated KEXINIT")
		}
		s := string(p[4 : 4+n])
		p = p[4+n:]
		return strings.Split(s, ","), nil
	}
	kex, err := nameList()
	if err != nil {
		return nil, err
	}
	hostKeys, err := nameList()
	if err != nil {
		return nil, err
	}

	res := &sshResult{Banner: banner, KexAlgorithms: kex, HostKeyAlgs: hostKeys, PQAlgorithms: []string{}}
	for _, k := range kex {
		if sshPQKex[k] {
			res.PQ = true
			res.PQAlgorithms = append(res.PQAlgorithms, k)
		}
	}
	return res, nil
}
