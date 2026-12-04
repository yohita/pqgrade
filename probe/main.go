// pqgrade-probe: fallback prober that runs on our own server (behind Cloudflare Tunnel).
// Used by the Worker when Workers sockets can't reach a target (e.g. Cloudflare IP ranges),
// and for SSH key-exchange checks.
//
//	GET /v1/tls?host=example.com&port=443   Authorization: Bearer $PROBE_TOKEN
//	GET /v1/ssh?host=example.com&port=22    Authorization: Bearer $PROBE_TOKEN
//	GET /healthz
package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const timeout = 5 * time.Second

var (
	token   = os.Getenv("PROBE_TOKEN")
	sem     = make(chan struct{}, 32) // max concurrent probes
	hostRe  = regexp.MustCompile(`^(?i)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$`)
	blocked = mustPrefixes(
		"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
		"192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15",
		"198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
		"::/128", "::1/128", "64:ff9b::/96", "100::/64", "2001:db8::/32", "2002::/16",
		"fc00::/7", "fe80::/10", "ff00::/8",
	)
)

func mustPrefixes(ss ...string) []netip.Prefix {
	out := make([]netip.Prefix, len(ss))
	for i, s := range ss {
		out[i] = netip.MustParsePrefix(s)
	}
	return out
}

func isBlocked(a netip.Addr) bool {
	a = a.Unmap()
	for _, p := range blocked {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

// resolvePublic resolves host and refuses if ANY address is private/reserved (SSRF guard).
// We then dial the returned IP directly so DNS can't be rebound between check and connect.
func resolvePublic(ctx context.Context, host string) (netip.Addr, error) {
	if len(host) > 253 || !hostRe.MatchString(host) {
		return netip.Addr{}, errors.New("invalid hostname")
	}
	if txts, err := net.DefaultResolver.LookupTXT(ctx, host); err == nil {
		for _, t := range txts {
			if strings.TrimSpace(t) == "pqgrade-optout=1" {
				return netip.Addr{}, errors.New("hostname has opted out of pqgrade checks")
			}
		}
	}
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil || len(addrs) == 0 {
		return netip.Addr{}, errors.New("hostname does not resolve")
	}
	for _, a := range addrs {
		if isBlocked(a) {
			return netip.Addr{}, errors.New("hostname resolves to a private or reserved address")
		}
	}
	for _, a := range addrs { // prefer IPv4
		if a.Unmap().Is4() {
			return a.Unmap(), nil
		}
	}
	return addrs[0], nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func handler(allowedPorts map[int]bool, probe func(ctx context.Context, host string, addr netip.Addr, port int) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		host := strings.ToLower(strings.TrimSuffix(r.URL.Query().Get("host"), "."))
		port, _ := strconv.Atoi(r.URL.Query().Get("port"))
		if !allowedPorts[port] {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "port not allowed"})
			return
		}
		select {
		case sem <- struct{}{}:
			defer func() { <-sem }()
		default:
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "busy, try again"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()
		addr, err := resolvePublic(ctx, host)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		res, err := probe(ctx, host, addr, port)
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "scan" {
		runScan(os.Args[2:])
		return
	}
	if token == "" {
		log.Fatal("PROBE_TOKEN must be set")
	}
	addr := os.Getenv("PROBE_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8080" // reached via cloudflared; not exposed publicly
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("GET /v1/tls", handler(map[int]bool{443: true, 8443: true}, probeTLS))
	mux.HandleFunc("GET /v1/ssh", handler(map[int]bool{22: true}, probeSSH))

	srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 15 * time.Second}
	log.Printf("pqgrade-probe listening on %s", addr)
	log.Fatal(srv.ListenAndServe())
}
