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

// ---- Server check ----
function render(r) {
  const el = $("#result");
  el.hidden = false;
  if (r.error) {
    el.className = "card";
    el.innerHTML = `<p class="err">${esc(r.error)}</p>`;
    return;
  }
  el.className = `card g-${r.grade.letter}`;
  el.innerHTML = `
    <div class="grade">
      <div class="letter">${esc(r.grade.letter)}</div>
      <div><strong>${esc(r.host)}:${esc(r.port)}</strong><br>${esc(r.grade.headline)}</div>
    </div>
    <ul>${r.grade.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
    <p class="fine"><small>Negotiated: ${esc(r.tls.version ?? "?")}, group <code>${esc(r.tls.groupName ?? "none")}</code>
      · via ${esc(r.via)} · ${r.cached ? "cached" : "fresh"}</small></p>`;
}

async function grade(host, port) {
  const btn = $("#check button");
  btn.disabled = true;
  btn.textContent = "Probing…";
  try {
    const res = await fetch(`/api/check?host=${encodeURIComponent(host)}&port=${port}`);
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

// Shareable URLs: pqgrade.com/example.com[:8443]
const m = location.pathname.slice(1).match(/^([a-z0-9.-]+\.[a-z]{2,})(?::(\d+))?$/i);
if (m) {
  $("#host").value = m[1];
  if (m[2]) $("#port").value = m[2];
  grade(m[1], m[2] || "443");
}

checkBrowser();
