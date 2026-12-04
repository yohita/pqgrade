> **Prefer [probe-node/](../../probe-node/)** for the production fallback: it runs the same code as the Worker.
> This Go server is kept as an alternative (it adds certificate details).

# Deploying the probe on our own server

The probe listens on `127.0.0.1:8080` only. The Worker reaches it through a Cloudflare Tunnel, so no inbound port is opened.

```bash
# build (from repo root, on any machine with Docker)
docker run --rm -v "$PWD/probe":/src -w /src -e CGO_ENABLED=0 -e GOOS=linux -e GOARCH=amd64 golang:1.26 go build -trimpath -ldflags=-s -o pqgrade-probe .

# on the server
sudo install -m 755 pqgrade-probe /usr/local/bin/
echo "PROBE_TOKEN=$(openssl rand -hex 32)" | sudo tee /etc/pqgrade-probe.env && sudo chmod 600 /etc/pqgrade-probe.env
sudo cp pqgrade-probe.service /etc/systemd/system/ && sudo systemctl enable --now pqgrade-probe

# tunnel (cloudflared installed and logged in)
cloudflared tunnel create pqgrade-probe
cloudflared tunnel route dns pqgrade-probe probe.pqgrade.com
# ~/.cloudflared/config.yml:
#   tunnel: pqgrade-probe
#   ingress:
#     - hostname: probe.pqgrade.com
#       service: http://127.0.0.1:8080
#     - service: http_status:404
sudo cloudflared service install
```

Then set the Worker's `PROBE_URL=https://probe.pqgrade.com` (wrangler.toml) and the `PROBE_TOKEN` secret to the same token.

Optional hardening: put a Cloudflare Access service-token policy on `probe.pqgrade.com` as a second lock beside the bearer token.
