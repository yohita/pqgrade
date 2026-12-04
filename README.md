# pqgrade.com

Outside-in check: does a server negotiate post-quantum (ML-KEM hybrid) key exchange?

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
| `probe/` | Go fallback probe for our own server: `/v1/tls` (with cert details) and `/v1/ssh` (KEXINIT algorithm list), plus `scan` subcommand. Deploy notes in `probe/deploy/`. |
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
  'go build -o /tmp/p . && cd /scan && /tmp/p scan -list data/tranco-top1000.csv -n 1000 -out results.json -summary summary.md'
```

## Open TODOs

- Verify Workers `connect()` from production against Cloudflare-hosted targets; wire `PROBE_URL` if it is blocked.
- Dashboard config above (WAF rule, Turnstile keys, KV).
- Dynamic per-host OG image; SSH check in the UI (via probe server); cert details in the report; API/CLI.
