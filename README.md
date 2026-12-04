# pqgrade

**Does your server speak post-quantum TLS?** [pqgrade.com](https://pqgrade.com) sends your server one TLS
ClientHello offering `X25519MLKEM768`, the hybrid post-quantum key exchange that Chrome, Firefox, Safari and
Cloudflare already use, and grades what it picks. You get a grade, a fix for your stack, and a badge.

![pqgrade](public/og.png)

- **A**: post-quantum hybrid key exchange. Recorded traffic is safe from "harvest now, decrypt later".
- **B**: supports it, but only after a HelloRetryRequest round trip.
- **C**: TLS 1.3 with classical key exchange only.
- **D**: TLS 1.2 or older. **F**: handshake refused.

pqgrade never claims a site is "quantum safe". Certificates are still classical everywhere, because no
public CA issues post-quantum certificates yet.

**What we found** ([scan/](scan/)): on 2026-12-04, 63.3% of the reachable Tranco top-1000 sites negotiated
post-quantum key exchange, 9 of the top 10.

**How it works.** A Cloudflare Pages Function opens a raw TCP socket (`cloudflare:sockets`), writes a
hand-built ClientHello ([src/tls.ts](src/tls.ts)), and parses the plaintext ServerHello. Cloudflare-hosted
targets, which Workers can't open sockets to, fall back to a small Node.js service on our own server
([probe-node/](probe-node/)) running the same code. It also checks SSH key exchange (`mlkem768x25519-sha256`).
The top-sites scans use a Go tool ([probe/](probe/)). Nothing beyond the hello is ever sent; see
[SECURITY.md](SECURITY.md), including how to opt out.

## Layout

| Path | What |
| --- | --- |
| `public/` | Static UI (Cloudflare Pages). Includes the "is your browser PQ?" check via `/cdn-cgi/trace` (works only when served through Cloudflare). |
| `functions/api/check.ts` | `GET /api/check?host=&port=`: rate limit → Turnstile → SSRF guard → probe → grade → KV cache (1h). |
| `functions/[page].ts` | Report pages `/<host>[:port]`: index.html with per-host title/OG tags so shared links unfurl with the grade. |
| `functions/badge/[file].ts` | Embeddable badge `/badge/<host>.svg[?style=dark]`, edge-cached, re-checked at most hourly. |
| `src/check.ts` | Shared probe → grade → cache pipeline. |
| `src/ratelimit.ts` | Per-IP limit (in-memory + optional `RATE_LIMITER` binding). |
| `src/tls.ts` | Hand-built TLS ClientHello (X25519MLKEM768 + X25519 key shares, TLS 1.3/1.2) and ServerHello/HRR parser. |
| `src/guard.ts` | Hostname validation, DoH resolution, private/reserved IP blocking. |
| `src/probe.ts` | Workers `connect()` probe + fallback to our own Go probe server. |
| `src/grade.ts` | A–F grading and copy. |
| `probe-node/` | **Fallback probe for our own server** (Node.js 22+). Same ClientHello code as the Worker; used for Cloudflare-hosted sites, which Workers can't reach. Setup in [probe-node/README.md](probe-node/README.md). |
| `probe/` | Go tools: the top-sites `scan` subcommand, plus an alternative Go probe server (`/v1/tls` with cert details, `/v1/ssh`). |
| `scan/` | Top-sites scan results (Tranco list, JSON + Markdown summary). |
| `scripts/og.py` | Regenerates `public/og.png`. |

## Dev

```bash
npm install
cp .dev.vars.example .dev.vars
npm run dev        # http://localhost:8788, try /google.com
npm run typecheck
```

Go probe (no local Go needed):

```bash
docker run --rm -v "$PWD/probe":/src -w /src golang:1.26 go vet ./...
```

## Badge

```html
<a href="https://pqgrade.com/example.com"><img src="https://pqgrade.com/badge/example.com.svg" alt="PQGRADE" height="20"></a>
```

Markdown: `[![PQGRADE](https://pqgrade.com/badge/example.com.svg)](https://pqgrade.com/example.com)`. Add `?style=dark` for footers.

## Launch config (Cloudflare dashboard)

- **WAF rate-limiting rule** (the real limit; in-code limiter is per-isolate): path starts with `/api/check` or `/badge/`, 20 requests / 10 s per IP → block 1 min.
- **Turnstile**: create a widget for pqgrade.com, set `TURNSTILE_SITEKEY` in wrangler.toml and `TURNSTILE_SECRET` as a Pages secret.
- **KV**: `npx wrangler kv namespace create CACHE`, uncomment the binding.
- **Web Analytics**: enable for the Pages project (cookie-less).

## Top-sites scan

```bash
curl -sfL -o scan/data/tranco-top1000.csv https://tranco-list.eu/download/<LIST_ID>/1000   # id from tranco-list.eu/api/lists/date/latest
docker run --rm -v "$PWD/probe":/src -v "$PWD/scan":/scan -w /src golang:1.26 sh -c \
  'go build -o /tmp/p . && cd /scan && /tmp/p scan -list data/tranco-top1000.csv -n 1000 -out results-YYYY-MM-DD.json -summary summary-YYYY-MM-DD.md'
python3 scripts/site-data.py   # refresh public/data/state.json, which drives the homepage infographics
```

## Open TODOs

- Deploy `probe-node` and set `PROBE_URL` / `PROBE_TOKEN` (confirmed: Workers can't reach Cloudflare-hosted sites).
- Dashboard config above (WAF rule, Turnstile keys, KV).
- Dynamic per-host OG image; SSH check in the UI (via probe server); cert details in the report; API/CLI.

## License

[MIT](LICENSE). Scan input from the [Tranco list](https://tranco-list.eu/); see [scan/README.md](scan/README.md) for attribution.
