import { fixesHtml, wireFixes } from "/fixes.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---- Is YOUR browser PQ? (only works when served through Cloudflare) ----
async function checkBrowser() {
  const out = $("#browser-result");
  try {
    const res = await fetch("/cdn-cgi/trace", { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const kv = Object.fromEntries(
      (await res.text()).trim().split("\n").map((l) => l.split("=")),
    );
    const kex = kv.kex;
    if (!kex) throw new Error("no kex in trace");
    const pq = /MLKEM|Kyber/i.test(kex);
    out.innerHTML = pq
      ? `<span class="ok">Yes.</span> Your browser negotiated <code>${esc(kex)}</code> with us.`
      : `<span class="no">No.</span> Your browser negotiated <code>${esc(kex)}</code>. Recent Chrome, Edge, Firefox and Safari use <code>X25519MLKEM768</code>.`;
  } catch {
    out.textContent = "Can't tell from here (this check only works on pqgrade.com).";
  }
}

// ---- Turnstile (invisible until needed; only if a site key is configured) ----
let turnstileReady = null;
let widgetId = null;
let pendingToken = null;

async function initTurnstile() {
  const cfg = await fetch("/api/config").then((r) => r.json()).catch(() => ({}));
  if (!cfg.turnstileSiteKey) return;
  turnstileReady = new Promise((resolve) => {
    window.onTurnstileLoad = () => {
      widgetId = window.turnstile.render("#turnstile", {
        sitekey: cfg.turnstileSiteKey,
        execution: "execute",
        appearance: "interaction-only",
        callback: (token) => pendingToken?.resolve(token),
        "error-callback": () => pendingToken?.reject(new Error("Bot check failed")),
      });
      resolve();
    };
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad";
    s.async = true;
    document.head.append(s);
  });
}

async function getToken() {
  if (!turnstileReady) return null;
  await turnstileReady;
  return new Promise((resolve, reject) => {
    pendingToken = { resolve, reject };
    window.turnstile.reset(widgetId); // tokens are single-use
    window.turnstile.execute(widgetId);
  });
}

// ---- Share ----
function shareHtml(r) {
  const url = `${location.origin}/${r.host}${r.port === 443 ? "" : `:${r.port}`}`;
  const text = r.grade.letter === "A"
    ? `${r.host} gets an A for post-quantum TLS. Does yours?`
    : `${r.host} gets a ${r.grade.letter} for post-quantum TLS. Check yours:`;
  const li = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`;
  const x = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  return `<div class="share">
    <button type="button" class="ghost" data-copy="${esc(url)}">Copy link</button>
    <a class="ghost" href="${li}" target="_blank" rel="noopener">Share on LinkedIn</a>
    <a class="ghost" href="${x}" target="_blank" rel="noopener">Post on X</a>
  </div>`;
}

// ---- Embed badge ----
function embedHtml(r) {
  const label = `${r.host}${r.port === 443 ? "" : `:${r.port}`}`;
  const page = `${location.origin}/${label}`;
  const badge = `${location.origin}/badge/${label}.svg`;
  const alt = "PQGRADE post-quantum TLS grade"; // the badge's grade changes over time; keep alt text neutral
  const html = `<a href="${page}"><img src="${badge}" alt="${alt}" height="20"></a>`;
  const htmlDark = `<a href="${page}"><img src="${badge}?style=dark" alt="${alt}" height="20"></a>`;
  const md = `[![${alt}](${badge})](${page})`;
  const intro = r.grade.letter === "A" || r.grade.letter === "B"
    ? "Show it off. The badge re-checks your site hourly and links to this live report."
    : "Fix it, then add the badge. It re-checks hourly, so it turns green on its own.";
  const row = (name, code) =>
    `<div class="embed-row"><span>${name}</span><pre>${esc(code)}</pre><button type="button" class="ghost" data-copy="${esc(code)}">Copy</button></div>`;
  return `<details class="embed"${r.grade.letter === "A" ? " open" : ""}>
    <summary>Add a PQGRADE badge to your site</summary>
    <p class="fine"><small>${intro}</small></p>
    <p><img src="${badge}" alt="${alt}" height="20"> <img src="${badge}?style=dark" alt="${alt}" height="20"></p>
    ${row("HTML", html)}${row("HTML (dark, for footers)", htmlDark)}${row("Markdown", md)}
  </details>`;
}

function wireShare(root) {
  root.querySelectorAll("[data-copy]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        btn.textContent = "Copied ✓";
      } catch {
        btn.textContent = "Select and copy";
      }
    }),
  );
}

// ---- Server check ----
function render(r) {
  const el = $("#result");
  el.hidden = false;
  if (r.error) {
    el.className = "card";
    el.innerHTML = `<p class="err">${esc(r.error)}</p>`;
    return;
  }
  const needsFix = r.grade.letter !== "A";
  el.className = `card g-${r.grade.letter}`;
  el.innerHTML = `
    <div class="grade">
      <div class="letter">${esc(r.grade.letter)}</div>
      <div><strong>${esc(r.host)}:${esc(r.port)}</strong><br>${esc(r.grade.headline)}</div>
    </div>
    <ul>${r.grade.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
    <p class="fine"><small>Negotiated: ${esc(r.tls.version ?? "?")}, group <code>${esc(r.tls.groupName ?? "none")}</code>
      · ${r.cached ? "cached result" : "checked just now"}</small></p>
    ${shareHtml(r)}
    ${needsFix ? fixesHtml() : ""}
    ${embedHtml(r)}`;
  wireShare(el);
  if (needsFix) wireFixes(el);
}

async function grade(host, port) {
  const btn = $("#check button");
  btn.disabled = true;
  btn.textContent = "Probing…";
  try {
    const headers = {};
    try {
      const token = await getToken();
      if (token) headers["cf-turnstile-response"] = token;
    } catch {
      return render({ error: "Bot check failed. Reload the page and try again." });
    }
    const res = await fetch(`/api/check?host=${encodeURIComponent(host)}&port=${port}`, { headers });
    render(await res.json());
  } catch {
    render({ error: "Network error talking to pqgrade." });
  } finally {
    btn.disabled = false;
    btn.textContent = "Grade it";
  }
}

$("#check").addEventListener("submit", (e) => {
  e.preventDefault();
  const host = $("#host").value.trim().replace(/^https?:\/\//, "").replace(/[/:].*$/, "").toLowerCase();
  const port = $("#port").value;
  if (!host) return;
  history.replaceState(null, "", `/${host}${port === "443" ? "" : `:${port}`}`);
  grade(host, port);
});

await initTurnstile();

// Shareable URLs: pqgrade.com/example.com[:8443]
const m = location.pathname.slice(1).match(/^([a-z0-9.-]+\.[a-z]{2,})(?::(\d+))?$/i);
if (m) {
  $("#host").value = m[1];
  if (m[2]) $("#port").value = m[2];
  grade(m[1], m[2] || "443");
}

checkBrowser();
