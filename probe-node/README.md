# pqgrade probe (Node.js)

Cloudflare Workers can't open raw sockets to Cloudflare's own IP ranges, so the Worker can't probe any
Cloudflare-hosted site. When that happens it asks this small service on our own server instead.
It runs the **same** ClientHello builder, parser and SSRF guard as the Worker (`src/tls.ts`, `src/guard.ts`),
bundled into one file. The only thing the server needs is Node.js 22+.

It listens on `127.0.0.1:18787` only. A local reverse proxy (CloudPanel's nginx, or a Cloudflare Tunnel) puts it
behind HTTPS at `https://probe.pqgrade.com`; every request needs the bearer token.

## Install on a CloudPanel server

1. **DNS** (Cloudflare, pqgrade.com zone): `A  probe  -> <server IP>`, **DNS only** (grey cloud).
2. **On your Mac**, build and upload:

   ```bash
   npm run package:probe
   scp -r probe-node/dist/pqgrade-probe root@SERVER:/tmp/
   ```

3. **On the server**:

   ```bash
   DOMAIN=probe.pqgrade.com bash /tmp/pqgrade-probe/setup.sh
   ```

   It checks for Node.js 22+ and a free port, installs `/opt/pqgrade-probe` as a hardened systemd service with a
   random token in `/etc/pqgrade-probe.env`, creates a CloudPanel **reverse proxy** site
   (`clpctl site:add:reverse-proxy`) to `127.0.0.1:18787`, issues a Let's Encrypt certificate, tests both ends,
   and prints the token. Re-run it any time to update; the token is kept.

4. **Cloudflare Pages** > pqgrade > Settings > Variables and secrets (Production): add secret
   `PROBE_TOKEN` = the printed token, then redeploy. (`PROBE_URL` is already set in `wrangler.toml`.)

Check: `https://pqgrade.pages.dev/api/check?host=cloudflare.com` returns a grade with `"via":"probe-server"`.

Without CloudPanel, run `bash setup.sh` without `DOMAIN` and use any reverse proxy or `cloudflared` to
`http://127.0.0.1:18787`.

## API

| Endpoint | |
| --- | --- |
| `GET /v1/tls?host=&port=443\|8443` | `HelloResult` JSON, same shape as the Worker's |
| `GET /v1/ssh?host=&port=22` | banner + KEXINIT algorithm lists, `pq` flag |
| `GET /healthz` | liveness |

All but `/healthz` need `Authorization: Bearer $PROBE_TOKEN`. Max 32 concurrent probes, 5 s timeout each.
