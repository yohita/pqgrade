// Per-stack fix guides. Keep these short and version-specific; link to vendor docs for detail.
export const FIXES = [
  {
    id: "nginx",
    name: "nginx",
    body: `Needs nginx built against <b>OpenSSL 3.5+</b> (check <code>nginx -V</code>). Then in your <code>server</code> or <code>http</code> block:
<pre>ssl_protocols TLSv1.2 TLSv1.3;
ssl_ecdh_curve X25519MLKEM768:X25519:prime256v1;</pre>
Reload with <code>nginx -s reload</code>.`,
  },
  {
    id: "apache",
    name: "Apache",
    body: `Needs mod_ssl linked against <b>OpenSSL 3.5+</b>. In your TLS virtual host:
<pre>SSLProtocol -all +TLSv1.2 +TLSv1.3
SSLOpenSSLConfCmd Groups X25519MLKEM768:X25519:prime256v1</pre>`,
  },
  {
    id: "caddy",
    name: "Caddy",
    body: `Caddy 2.10+ (built with Go 1.24+) offers X25519MLKEM768 <b>by default</b>. Upgrade Caddy.
If your Caddyfile sets <code>curves</code> in a <code>tls</code> block, add <code>x25519mlkem768</code> or remove the line.`,
  },
  {
    id: "go",
    name: "Go",
    body: `Go 1.24+ enables X25519MLKEM768 <b>by default</b>. Upgrade, and either remove a custom
<code>tls.Config.CurvePreferences</code> or put <code>tls.X25519MLKEM768</code> first.
Make sure <code>GODEBUG=tlsmlkem=0</code> isn't set.`,
  },
  {
    id: "node",
    name: "Node.js",
    body: `Needs a Node build with <b>OpenSSL 3.5+</b> (check <code>node -p process.versions.openssl</code>).
If you set <code>ecdhCurve</code> in <code>tls.createServer</code>/<code>https.createServer</code>, use:
<pre>ecdhCurve: "X25519MLKEM768:X25519:P-256"</pre>
Behind a proxy or load balancer? Fix it there instead; that's where TLS ends.`,
  },
  {
    id: "haproxy",
    name: "HAProxy",
    body: `Needs HAProxy linked against <b>OpenSSL 3.5+</b>. In <code>global</code>:
<pre>ssl-default-bind-curves X25519MLKEM768:X25519:P-256</pre>`,
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    body: `Proxied (orange-cloud) hostnames get hybrid post-quantum TLS to visitors <b>automatically</b>.
Got a C anyway? The hostname is probably DNS-only (grey cloud), or traffic bypasses Cloudflare. Turn on the proxy for it.`,
  },
  {
    id: "aws",
    name: "AWS",
    body: `On an Application or Network Load Balancer, switch the HTTPS listener to a TLS security policy that includes
post-quantum hybrid key exchange (policies with <code>PQ</code> in the name). See AWS's ELB security-policy docs for the current list.`,
  },
];

export function fixesHtml() {
  const tabs = FIXES.map((f, i) =>
    `<button type="button" role="tab" class="tab" aria-selected="${i === 0}" data-fix="${f.id}">${f.name}</button>`,
  ).join("");
  const panels = FIXES.map((f, i) =>
    `<div role="tabpanel" class="panel" data-fix="${f.id}" ${i === 0 ? "" : "hidden"}>${f.body}</div>`,
  ).join("");
  return `<div class="fixes"><h3>How to fix it</h3><div role="tablist" class="tabs">${tabs}</div>${panels}
<p class="fine"><small>Fixed it? Re-check in an hour (results are cached), or after your CDN cache clears.</small></p></div>`;
}

export function wireFixes(root) {
  root.querySelectorAll(".tab").forEach((tab) =>
    tab.addEventListener("click", () => {
      root.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
      root.querySelectorAll(".panel").forEach((p) => (p.hidden = p.dataset.fix !== tab.dataset.fix));
    }),
  );
}
