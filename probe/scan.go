package main

// `pqgrade-probe scan`: grade a ranked domain list (e.g. Tranco top 1000) and write JSON + a Markdown summary.
//
//	pqgrade-probe scan -list tranco.csv -n 1000 -c 32 -out results.json -summary summary.md

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type scanRow struct {
	Rank       int    `json:"rank"`
	Domain     string `json:"domain"`
	Host       string `json:"host,omitempty"` // what we actually reached (domain or www.domain)
	OK         bool   `json:"ok"`
	Error      string `json:"error,omitempty"`
	Version    string `json:"version,omitempty"`
	Group      string `json:"group,omitempty"`
	PQ         bool   `json:"pq"`
	Grade      string `json:"grade,omitempty"`
	CertKeyAlg string `json:"certKeyAlg,omitempty"`
}

// Mirrors src/grade.ts. The Go client can't observe a HelloRetryRequest, so there is no B here.
func letter(r *tlsResult) string {
	switch {
	case r.VersionCode != 0x0304:
		return "D"
	case r.PQ:
		return "A"
	default:
		return "C"
	}
}

func scanOne(rank int, domain string) scanRow {
	row := scanRow{Rank: rank, Domain: domain}
	var lastErr error
	for _, host := range []string{domain, "www." + domain} {
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		addr, err := resolvePublic(ctx, host)
		if err == nil {
			var res any
			res, err = probeTLS(ctx, host, addr, 443)
			if err == nil {
				t := res.(*tlsResult)
				cancel()
				row.Host, row.OK, row.Version, row.Group, row.PQ, row.Grade = host, true, t.Version, t.GroupName, t.PQ, letter(t)
				if t.Cert != nil {
					row.CertKeyAlg = t.Cert.KeyAlgorithm
				}
				return row
			}
		}
		cancel()
		lastErr = err
	}
	row.Error = lastErr.Error()
	return row
}

func runScan(args []string) {
	fs := flag.NewFlagSet("scan", flag.ExitOnError)
	list := fs.String("list", "", "CSV of rank,domain (Tranco format)")
	n := fs.Int("n", 1000, "how many domains to scan")
	conc := fs.Int("c", 32, "concurrent probes")
	out := fs.String("out", "results.json", "JSON output")
	summary := fs.String("summary", "summary.md", "Markdown summary output")
	_ = fs.Parse(args)

	f, err := os.Open(*list)
	if err != nil {
		log.Fatal(err)
	}
	recs, err := csv.NewReader(f).ReadAll()
	f.Close()
	if err != nil {
		log.Fatal(err)
	}
	if len(recs) > *n {
		recs = recs[:*n]
	}

	rows := make([]scanRow, len(recs))
	jobs := make(chan int)
	var wg sync.WaitGroup
	var mu sync.Mutex
	done := 0
	start := time.Now()
	for w := 0; w < *conc; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				rank, _ := strconv.Atoi(recs[i][0])
				rows[i] = scanOne(rank, strings.ToLower(strings.TrimSpace(recs[i][1])))
				mu.Lock()
				done++
				if done%100 == 0 {
					log.Printf("%d/%d", done, len(recs))
				}
				mu.Unlock()
			}
		}()
	}
	for i := range recs {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	log.Printf("scanned %d domains in %s", len(rows), time.Since(start).Round(time.Second))

	js, _ := json.MarshalIndent(rows, "", "  ")
	if err := os.WriteFile(*out, js, 0o644); err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(*summary, []byte(summarize(rows, *list)), 0o644); err != nil {
		log.Fatal(err)
	}
}

func pct(a, b int) string {
	if b == 0 {
		return "0%"
	}
	return fmt.Sprintf("%.1f%%", 100*float64(a)/float64(b))
}

func summarize(rows []scanRow, source string) string {
	var ok, pq, tls13 int
	groups := map[string]int{}
	grades := map[string]int{}
	tiers := []struct {
		name   string
		max    int
		ok, pq int
	}{{"Top 10", 10, 0, 0}, {"Top 100", 100, 0, 0}, {"Top 1000", 1000, 0, 0}}
	var classical []scanRow
	for _, r := range rows {
		if !r.OK {
			continue
		}
		ok++
		grades[r.Grade]++
		g := r.Group
		if g == "" {
			g = "(TLS 1.2: not reported)"
		}
		groups[g]++
		if r.Version == "TLS 1.3" {
			tls13++
		}
		if r.PQ {
			pq++
		} else {
			classical = append(classical, r)
		}
		for i := range tiers {
			if r.Rank <= tiers[i].max {
				tiers[i].ok++
				if r.PQ {
					tiers[i].pq++
				}
			}
		}
	}

	var b strings.Builder
	fmt.Fprintf(&b, "# Post-quantum TLS across the top %d sites\n\n", len(rows))
	fmt.Fprintf(&b, "Scanned %s from `%s`. One TLS ClientHello per site offering X25519MLKEM768 + X25519 (Go crypto/tls), apex first, then `www.`.\n\n", time.Now().UTC().Format("2006-01-02"), source)
	fmt.Fprintf(&b, "- Reachable over HTTPS: **%d / %d** (the rest are API/CDN/tracking domains with no web server on the apex or www)\n", ok, len(rows))
	fmt.Fprintf(&b, "- Post-quantum key exchange: **%d / %d = %s** of reachable sites\n", pq, ok, pct(pq, ok))
	fmt.Fprintf(&b, "- TLS 1.3: %d / %d = %s\n\n", tls13, ok, pct(tls13, ok))

	b.WriteString("| Tier | Reachable | Post-quantum | Share |\n|---|---|---|---|\n")
	for _, t := range tiers {
		fmt.Fprintf(&b, "| %s | %d | %d | %s |\n", t.name, t.ok, t.pq, pct(t.pq, t.ok))
	}

	b.WriteString("\n## Grades\n\n| Grade | Sites |\n|---|---|\n")
	for _, g := range []string{"A", "C", "D"} {
		fmt.Fprintf(&b, "| %s | %d |\n", g, grades[g])
	}

	b.WriteString("\n## Negotiated key exchange\n\n| Group | Sites |\n|---|---|\n")
	type kv struct {
		k string
		v int
	}
	var gs []kv
	for k, v := range groups {
		gs = append(gs, kv{k, v})
	}
	sort.Slice(gs, func(i, j int) bool { return gs[i].v > gs[j].v })
	for _, g := range gs {
		fmt.Fprintf(&b, "| `%s` | %d |\n", g.k, g.v)
	}

	b.WriteString("\n## Highest-ranked sites still on classical key exchange\n\n| Rank | Site | Negotiated |\n|---|---|---|\n")
	for i, r := range classical {
		if i == 25 {
			break
		}
		g := r.Group
		if g == "" {
			g = r.Version
		}
		fmt.Fprintf(&b, "| %d | %s | %s |\n", r.Rank, r.Host, g)
	}
	return b.String()
}
