# pqgrade.com

Outside-in check: does a server negotiate post-quantum (ML-KEM hybrid) key exchange?

## Layout

| Path | What |
| --- | --- |
| `public/` | Static UI (Cloudflare Pages). Includes the "is your browser PQ?" check via `/cdn-cgi/trace` (works only when served through Cloudflare). |
| `functions/api/check.ts` | `GET /api/check?host=&port=` Pages Function: SSRF guard → probe → grade → KV cache (1h). |
| `src/tls.ts` | Hand-built TLS ClientHello (X25519MLKEM768 + X25519 key shares, TLS 1.3/1.2) and ServerHello/HRR parser. |
| `src/guard.ts` | Hostname validation, DoH resolution, private/reserved IP blocking. |
| `src/probe.ts` | Workers `connect()` probe + fallback to our own Go probe server. |
| `src/grade.ts` | A–F grading and copy. |
| `probe/` | Go fallback probe for our own server: `/v1/tls` (with cert details) and `/v1/ssh` (KEXINIT algorithm list). Deploy notes in `probe/deploy/`. |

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

## Open TODOs

- Verify Workers `connect()` from production against Cloudflare-hosted targets; wire `PROBE_URL` if it is blocked.
- Per-IP rate limit (Workers Rate Limiting binding) and Turnstile widget in the UI (`TURNSTILE_SECRET` server side is already wired).
- KV namespace for `CACHE`.
- SSH check in the UI (via probe server), cert details in the report, per-stack fix guides, badges, API/CLI.
