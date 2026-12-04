package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"net"
	"net/netip"
	"strconv"
	"time"
)

var pqGroups = map[tls.CurveID]bool{tls.X25519MLKEM768: true, tls.SecP256r1MLKEM768: true, tls.SecP384r1MLKEM1024: true}

type certInfo struct {
	Subject      string    `json:"subject"`
	Issuer       string    `json:"issuer"`
	KeyAlgorithm string    `json:"keyAlgorithm"`
	SigAlgorithm string    `json:"sigAlgorithm"`
	NotAfter     time.Time `json:"notAfter"`
	Valid        bool      `json:"valid"`
	VerifyError  string    `json:"verifyError,omitempty"`
}

// Same shape as the Worker's HelloResult, plus certificate details.
type tlsResult struct {
	Kind        string    `json:"kind"`
	Version     string    `json:"version"`
	VersionCode uint16    `json:"versionCode"`
	Group       uint16    `json:"group,omitempty"`
	GroupName   string    `json:"groupName,omitempty"`
	PQ          bool      `json:"pq"`
	CipherSuite uint16    `json:"cipherSuite"`
	Cert        *certInfo `json:"cert,omitempty"`
}

func probeTLS(ctx context.Context, host string, addr netip.Addr, port int) (any, error) {
	d := net.Dialer{Timeout: timeout}
	raw, err := d.DialContext(ctx, "tcp", net.JoinHostPort(addr.String(), strconv.Itoa(port)))
	if err != nil {
		return nil, err
	}
	defer raw.Close()
	_ = raw.SetDeadline(time.Now().Add(timeout))

	conn := tls.Client(raw, &tls.Config{
		ServerName:         host,
		InsecureSkipVerify: true, // we verify below so we can still report on bad certs
		MinVersion:         tls.VersionTLS12,
		CurvePreferences:   []tls.CurveID{tls.X25519MLKEM768, tls.X25519, tls.CurveP256, tls.CurveP384},
	})
	if err := conn.HandshakeContext(ctx); err != nil {
		return nil, err
	}
	st := conn.ConnectionState()

	res := &tlsResult{
		Kind:        "server_hello",
		Version:     tls.VersionName(st.Version),
		VersionCode: st.Version,
		CipherSuite: st.CipherSuite,
	}
	if st.CurveID != 0 { // Go 1.25+
		res.Group = uint16(st.CurveID)
		res.GroupName = st.CurveID.String()
		res.PQ = pqGroups[st.CurveID]
	}
	if len(st.PeerCertificates) > 0 {
		leaf := st.PeerCertificates[0]
		ci := &certInfo{
			Subject:      leaf.Subject.CommonName,
			Issuer:       leaf.Issuer.CommonName,
			KeyAlgorithm: leaf.PublicKeyAlgorithm.String(),
			SigAlgorithm: leaf.SignatureAlgorithm.String(),
			NotAfter:     leaf.NotAfter,
		}
		inter := x509.NewCertPool()
		for _, c := range st.PeerCertificates[1:] {
			inter.AddCert(c)
		}
		if _, err := leaf.Verify(x509.VerifyOptions{DNSName: host, Intermediates: inter}); err != nil {
			ci.VerifyError = err.Error()
		} else {
			ci.Valid = true
		}
		res.Cert = ci
	}
	return res, nil
}
