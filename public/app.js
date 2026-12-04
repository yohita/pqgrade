import { fixesHtml, wireFixes } from "/fixes.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

let STATE = null; // latest top-sites scan, for the "state of the web" section and result comparisons

// ---------------------------------------------------------------- browser check
async function checkBrowser() {
  const out = $("#browser-result");
  const card = $(".browser-card");
  try {
    const res = await fetch("/cdn-cgi/trace", { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const kv = Object.fromEntries((await res.text()).trim().split("\n").map((l) => l.split("=")));
    const kex = kv.kex;
    if (!kex) throw new Error("no kex in trace");
    const pq = /MLKEM|Kyber/i.test(kex);
    card.classList.add(pq ? "is-pq" : "not-pq");
    out.innerHTML = pq
      ? `<span class="ok">Yes.</span> Your browser just negotiated <code>${esc(kex)}</code> with us. Your side of the handshake is ready.`
      : `<span class="no">Not yet.</span> Your browser negotiated <code>${esc(kex)}</code>. Recent Chrome, Edge, Firefox and Safari use <code>X25519MLKEM768</code>; try updating.`;
  } catch {
    out.textContent = "We can only tell on pqgrade.com itself, where Cloudflare reports the key exchange your browser used.";
  }
}

// ---------------------------------------------------------------- turnstile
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

// ---------------------------------------------------------------- result pieces
const FILL = { A: 1, B: 0.8, C: 0.55, D: 0.3, F: 0.12 };

function medal(letter) {
  const c = 2 * Math.PI * 48;
  return `<div class="medal" role="img" aria-label="Grade ${letter}">
    <svg viewBox="0 0 112 112"><circle class="track" cx="56" cy="56" r="48"/>
      <circle class="meter" cx="56" cy="56" r="48" stroke-dasharray="${c}" stroke-dashoffset="${c}" data-target="${c * (1 - (FILL[letter] ?? 0))}"/></svg>
    <b>${esc(letter)}</b></div>`;
}

function trunc(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function handshakeSvg(r) {
  const t = r.tls;
  const letter = r.grade.letter;
  const tone = letter === "A" ? "good" : letter === "B" || letter === "C" ? "warn" : "bad";
  const answer = t.kind === "alert"
    ? `Alert · handshake refused`
    : `ServerHello · ${t.version ?? "?"} · ${t.groupName ?? "classical (TLS 1.2)"}`;
  const label = `Handshake: we offered X25519MLKEM768 and X25519; the server answered ${esc(answer)}`;
  const wide = `<svg class="hs-wide" viewBox="0 0 680 150" role="img" aria-label="${label}">
    <rect x="16" y="45" width="150" height="60" rx="12" class="hs-node"/>
    <text x="91" y="72" class="hs-title center">pqgrade</text><text x="91" y="90" class="t-sub center">probe</text>
    <rect x="514" y="45" width="150" height="60" rx="12" class="hs-node"/>
    <text x="589" y="72" class="hs-title center">${esc(trunc(r.host, 17))}</text><text x="589" y="90" class="t-sub center">:${esc(r.port)}</text>
    <path d="M172 58H506" class="flow" marker-end="url(#arrow)"/>
    <text x="339" y="40" class="t-pill">ClientHello · offers X25519MLKEM768, X25519</text>
    <path d="M506 94H172" class="flow" style="stroke:var(--${tone})" marker-end="url(#arrow-${tone})"/>
    <text x="339" y="124" class="t-pill" style="fill:var(--${tone})">${esc(answer)}</text>
  </svg>`;
  const tall = `<svg class="hs-tall" viewBox="0 0 300 250" role="img" aria-label="${label}">
    <rect x="75" y="10" width="150" height="46" rx="12" class="hs-node"/>
    <text x="150" y="38" class="hs-title center">pqgrade probe</text>
    <rect x="75" y="194" width="150" height="46" rx="12" class="hs-node"/>
    <text x="150" y="222" class="hs-title center">${esc(trunc(r.host, 17))}</text>
    <path d="M120 62V188" class="flow" marker-end="url(#arrow)"/>
    <path d="M180 188V62" class="flow" style="stroke:var(--${tone})" marker-end="url(#arrow-${tone})"/>
    <text x="112" y="112" class="t-pill" text-anchor="end" style="text-anchor:end">ClientHello</text>
    <text x="112" y="128" class="t-sub" text-anchor="end" style="text-anchor:end">X25519MLKEM768</text>
    <text x="112" y="142" class="t-sub" text-anchor="end" style="text-anchor:end">+ X25519</text>
    <text x="188" y="112" class="t-pill" style="text-anchor:start;fill:var(--${tone})">${t.kind === "alert" ? "Alert" : "ServerHello"}</text>
    <text x="188" y="128" class="t-sub" style="fill:var(--${tone})">${esc(t.kind === "alert" ? "refused" : t.version ?? "")}</text>
    <text x="188" y="142" class="t-sub" style="fill:var(--${tone})">${esc(t.kind === "alert" ? "" : t.groupName ?? "classical")}</text>
  </svg>`;
  return `<div class="handshake">${wide}${tall}</div>`;
}

function checksHtml(r) {
  const t = r.tls;
  const refused = t.kind === "alert";
  const tls13 = t.versionCode === 0x0304;
  const row = (k, ok, v, d) =>
    `<div class="check"><div class="k">${k}</div><div class="v"><span class="ico ${ok}">${ok === "ok" ? "✓" : ok === "no" ? "✕" : "•"}</span>${v}</div><div class="d">${d}</div></div>`;
  return `<div class="checks">
    ${row("Key exchange", t.pq ? "ok" : "no", t.pq ? "Post-quantum hybrid" : refused ? "Not negotiated" : "Classical only",
      t.pq ? `<code>${esc(t.groupName)}</code>` : refused ? "The server refused our hello." : `Picked <code>${esc(t.groupName ?? "ECDHE")}</code>`)}
    ${row("Protocol", tls13 ? "ok" : "no", refused ? "Refused" : esc(t.version), tls13 ? "Required for PQ key exchange" : "PQ key exchange needs TLS 1.3")}
    ${row("Certificate", "meh", "Classical", "RSA/ECDSA, like every site today")}
  </div>`;
}

function companyHtml(r) {
  if (!STATE) return "";
  const share = pct(STATE.pq, STATE.reachable);
  const names = (pred) => STATE.notable.filter(pred).filter((n) => n.host !== r.host).slice(0, 3).map((n) => `<b>${esc(n.host)}</b>`);
  const list = (a) => a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a.at(-1)}` : a[0] ?? "";
  const g = r.grade.letter;
  if (g === "A" || g === "B") {
    return `<p class="company">In good company: ${list(names((n) => n.grade === "A"))} pass too. You're in the ${share}% of top sites that are ready.</p>`;
  }
  if (g === "C") {
    return `<p class="company">${list(names((n) => n.grade === "C"))} are still classical too. That's company, not an excuse: ${share}% of top sites already made the switch.</p>`;
  }
  return `<p class="company">Behind the pack: ${pct(STATE.tls13, STATE.reachable)}% of top sites already run TLS 1.3, the first step.</p>`;
}

// ---------------------------------------------------------------- share + embed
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
    <p class="fine">${intro}</p>
    <p><img src="${badge}" alt="${alt}" height="20"> <img src="${badge}?style=dark" alt="${alt}" height="20"></p>
    ${row("HTML", html)}${row("HTML (dark, for footers)", htmlDark)}${row("Markdown", md)}
  </details>`;
}

function wireCopy(root) {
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

// ---------------------------------------------------------------- render
function showProbing(host) {
  const el = $("#result");
  el.hidden = false;
  el.className = "card probing";
  el.innerHTML = `<svg viewBox="0 0 220 60" aria-hidden="true">
      <rect x="2" y="15" width="56" height="30" rx="8" class="hs-node"/><rect x="162" y="15" width="56" height="30" rx="8" class="hs-node"/>
      <path d="M62 30H158" class="flow" marker-end="url(#arrow)"/></svg>
    <p>Saying hello to <b>${esc(host)}</b>…</p>`;
}

function render(r) {
  const el = $("#result");
  el.hidden = false;
  if (r.error) {
    el.className = "card result";
    el.innerHTML = `<p class="err">${esc(r.error)}</p>`;
    return;
  }
  const g = r.grade.letter;
  const needsFix = g !== "A";
  const when = r.checkedAt ? new Date(r.checkedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
  el.className = `card result tone-${g}`;
  el.innerHTML = `
    <div class="result-top">
      ${medal(g)}
      <div>
        <div class="host-line">${esc(r.host)}${r.port === 443 ? "" : `:${esc(r.port)}`}</div>
        <p class="headline">${esc(r.grade.headline)}</p>
        <div class="chips">
          <span class="chip">${esc(r.tls.version ?? "no TLS")}</span>
          ${r.tls.groupName ? `<span class="chip">${esc(r.tls.groupName)}</span>` : ""}
          <span class="chip">${r.cached ? "cached" : "live"} · ${esc(when)}</span>
        </div>
      </div>
    </div>
    ${handshakeSvg(r)}
    ${checksHtml(r)}
    ${companyHtml(r)}
    ${shareHtml(r)}
    ${needsFix ? fixesHtml() : ""}
    ${embedHtml(r)}
    <p class="fine">${r.grade.notes.map(esc).join(" ")}</p>`;
  wireCopy(el);
  if (needsFix) wireFixes(el);
  requestAnimationFrame(() => el.querySelectorAll(".meter").forEach((m) => m.setAttribute("stroke-dashoffset", m.dataset.target)));
}

async function grade(host, port) {
  const btn = $("#check button");
  btn.disabled = true;
  btn.textContent = "Probing…";
  showProbing(host);
  $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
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

// ---------------------------------------------------------------- state of the web
const GROUP_COLORS = { X25519MLKEM768: "var(--good)", X25519: "var(--warn)", CurveP256: "var(--amber)", CurveP384: "var(--muted)" };

function renderState(s) {
  const share = pct(s.pq, s.reachable);
  const c = 2 * Math.PI * 90;
  $("#state-sub").textContent =
    `We sent one ClientHello to each of the ${s.source} sites on ${new Date(s.date).toLocaleDateString([], { dateStyle: "long" })}. Here's who answered with post-quantum key exchange.`;
  $("#now-stat").textContent = `${share}% of the top 1,000 sites negotiate post-quantum key exchange today. Is yours one of them?`;

  const tiers = s.tiers.map((t) => `<div class="bar-row"><span>${esc(t.label)}</span>
      <div class="bar" role="img" aria-label="${pct(t.pq, t.reachable)}%"><i style="width:${pct(t.pq, t.reachable)}%"></i></div>
      <b>${pct(t.pq, t.reachable)}%</b></div>`).join("");
  const groups = s.groups.map((g) => `<i style="width:${(100 * g.count) / s.reachable}%;background:${GROUP_COLORS[g.name] ?? "var(--line)"}" title="${esc(g.name)}: ${g.count}"></i>`).join("");
  const legend = s.groups.map((g) => `<span style="--c:${GROUP_COLORS[g.name] ?? "var(--line)"}"><code>${esc(g.name)}</code> ${g.count}</span>`).join("");
  const tag = (n) => `<a class="tag ${n.grade === "A" ? "ok" : n.grade === "C" ? "no" : "bad"}" href="/${esc(n.host)}" title="Rank ${n.rank}: ${esc(n.group ?? "")}">${esc(n.host)}</a>`;

  $("#state-body").innerHTML = `
    <div class="card donut-card">
      <div class="donut" role="img" aria-label="${share}% of reachable top sites use post-quantum key exchange">
        <svg viewBox="0 0 220 220">
          <defs><linearGradient id="donut-grad" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="var(--brand)"/><stop offset="1" stop-color="var(--good)"/></linearGradient></defs>
          <circle class="track" cx="110" cy="110" r="90"/>
          <circle class="arc" cx="110" cy="110" r="90" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - share / 100)}"/>
        </svg>
        <div class="donut-label"><b>${share}%</b><span>post-quantum</span></div>
      </div>
      <p><b>${s.pq}</b> of <b>${s.reachable}</b> reachable sites</p>
    </div>
    <div class="stat-stack">
      <div class="card stat-card"><h3>Bigger sites lead</h3>${tiers}</div>
      <div class="card stat-card"><h3>What servers actually picked</h3>
        <div class="stacked" role="img" aria-label="Key exchange breakdown">${groups}</div>
        <div class="legend">${legend}</div></div>
    </div>
    <div class="who">
      <div class="card stat-card"><h3><span class="g g-A">A</span> Already post-quantum</h3>
        <div class="tags">${s.notable.filter((n) => n.grade === "A").map(tag).join("")}</div></div>
      <div class="card stat-card"><h3><span class="g g-C">C</span> Still classical</h3>
        <div class="tags">${s.notable.filter((n) => n.grade !== "A").map(tag).join("")}</div></div>
    </div>
    <p class="source">Source: ${esc(s.source)} (Tranco list), scanned ${esc(s.date)} from one vantage point. ${s.scanned - s.reachable} domains had no HTTPS on the apex or www (APIs, CDNs, trackers).
      <a href="https://github.com/yohita/pqgrade/tree/main/scan" rel="noopener">Raw data and method</a>.</p>`;
}

async function loadState() {
  try {
    STATE = await fetch("/data/state.json").then((r) => r.json());
    renderState(STATE);
  } catch {
    $("#state").hidden = true;
  }
}

// ---------------------------------------------------------------- boot
$("#check").addEventListener("submit", (e) => {
  e.preventDefault();
  const host = $("#host").value.trim().replace(/^https?:\/\//, "").replace(/[/:].*$/, "").toLowerCase();
  const port = $("#port").value;
  if (!host) return;
  history.replaceState(null, "", `/${host}${port === "443" ? "" : `:${port}`}`);
  grade(host, port);
});

checkBrowser();
const stateLoaded = loadState();
await initTurnstile();

// Shareable URLs: pqgrade.com/example.com[:8443]
const m = location.pathname.slice(1).match(/^([a-z0-9.-]+\.[a-z]{2,})(?::(\d+))?$/i);
if (m) {
  $("#host").value = m[1];
  if (m[2]) $("#port").value = m[2];
  await stateLoaded; // so the result can compare against the scan
  grade(m[1], m[2] || "443");
}
