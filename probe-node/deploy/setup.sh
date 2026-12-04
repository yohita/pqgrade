#!/usr/bin/env bash
# Install or update the pqgrade probe on this server. Safe to re-run (updates code, keeps the token).
#
#   sudo bash setup.sh                                   # service only (127.0.0.1:18787)
#   sudo DOMAIN=probe.pqgrade.com bash setup.sh          # + CloudPanel reverse proxy + Let's Encrypt
#
# Run it from the folder holding server.mjs and pqgrade-probe.service.
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PROBE_PORT:-18787}"
DOMAIN="${DOMAIN:-}"
SITE_USER="${SITE_USER:-pqprobe}"
say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)."; exit 1; }
for f in server.mjs pqgrade-probe.service; do [ -f "$f" ] || { echo "Missing $f next to setup.sh"; exit 1; }; done

say "Checking Node.js"
NODE_BIN="$(command -v node || true)"
case "$NODE_BIN" in
  ""|/root/*|/home/*)
    echo "Need a system-wide Node.js 22+ (in /usr/bin or /usr/local/bin); found: '${NODE_BIN:-none}'."
    echo "On Debian/Ubuntu:  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs"
    exit 1 ;;
esac
major="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge 22 ] || { echo "Node.js 22+ required, found $("$NODE_BIN" -v)"; exit 1; }
echo "$NODE_BIN $("$NODE_BIN" -v)"

say "Checking port $PORT"
if ss -ltnH "sport = :$PORT" | grep -q . && ! systemctl is-active --quiet pqgrade-probe; then
  echo "Port $PORT is already used by something else. Re-run with PROBE_PORT=<free port>."; exit 1
fi
echo "ok"

say "Installing service"
install -d -m 755 /opt/pqgrade-probe
install -m 644 server.mjs /opt/pqgrade-probe/server.mjs
sed "s#^ExecStart=.*#ExecStart=$NODE_BIN /opt/pqgrade-probe/server.mjs#" pqgrade-probe.service > /etc/systemd/system/pqgrade-probe.service
if [ ! -f /etc/pqgrade-probe.env ]; then
  ( umask 077; printf 'PROBE_TOKEN=%s\nPROBE_ADDR=127.0.0.1:%s\n' "$(openssl rand -hex 32)" "$PORT" > /etc/pqgrade-probe.env )
  echo "Created /etc/pqgrade-probe.env with a new token."
else
  sed -i "s#^PROBE_ADDR=.*#PROBE_ADDR=127.0.0.1:$PORT#" /etc/pqgrade-probe.env
fi
systemctl daemon-reload
systemctl enable pqgrade-probe >/dev/null
systemctl restart pqgrade-probe
for _ in 1 2 3 4 5; do curl -fsS "127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && break; sleep 1; done
curl -fsS "127.0.0.1:$PORT/healthz" && echo "  <- probe is up on 127.0.0.1:$PORT"

TOKEN="$(grep '^PROBE_TOKEN=' /etc/pqgrade-probe.env | cut -d= -f2)"
code="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "127.0.0.1:$PORT/v1/tls?host=cloudflare.com&port=443")"
echo "Local test probe of cloudflare.com: HTTP $code"

if [ -n "$DOMAIN" ]; then
  command -v clpctl >/dev/null || { echo "clpctl (CloudPanel CLI) not found; skipping reverse proxy."; exit 1; }
  say "CloudPanel reverse proxy: https://$DOMAIN -> 127.0.0.1:$PORT"
  if [ -e "/etc/nginx/sites-enabled/$DOMAIN.conf" ]; then
    echo "Site $DOMAIN already exists in CloudPanel; leaving it as is."
  else
    clpctl site:add:reverse-proxy --domainName="$DOMAIN" --reverseProxyUrl="http://127.0.0.1:$PORT" \
      --siteUser="$SITE_USER" --siteUserPassword="$(openssl rand -base64 24 | tr -d '/+=')"
  fi

  say "Let's Encrypt certificate for $DOMAIN"
  server_ip="$(curl -4 -fsS https://api.ipify.org || true)"
  dns_ip="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)"
  echo "server IP: ${server_ip:-?}   $DOMAIN resolves to: ${dns_ip:-nothing}"
  if [ -n "$server_ip" ] && [ "$dns_ip" != "$server_ip" ]; then
    echo "DNS for $DOMAIN doesn't point here yet. Add an A record $DOMAIN -> $server_ip (DNS only / grey cloud),"
    echo "wait a minute, then re-run this script to get the certificate."
  else
    clpctl lets-encrypt:install:certificate --domainName="$DOMAIN" || echo "Certificate request failed; check DNS and re-run."
    say "Public test"
    curl -fsS "https://$DOMAIN/healthz" && echo "  <- https://$DOMAIN is serving the probe"
  fi
fi

say "Done"
echo "Pages secret PROBE_TOKEN (copy from here, keep it private):"
echo "$TOKEN"
