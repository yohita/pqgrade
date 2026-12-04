// Embeddable badge: /badge/<host>[:port].svg[?style=dark]
// Wrapped in a link to pqgrade.com/<host> by the embed snippet. Always reflects a recent check
// (re-checked at most hourly), so a regression turns the badge orange: that's what makes it trustworthy.
import { cachedReport, freshReport, type Env, type Report } from "../../src/check";
import { ALLOWED_PORTS, normalizeHost } from "../../src/guard";
import { allow } from "../../src/ratelimit";

const COLORS: Record<string, string> = { A: "#2f9e44", B: "#e8a400", C: "#e8590c", D: "#e03131", F: "#c92a2a", "?": "#868e96" };

// Rough Verdana 11px advance widths: good enough for a badge, no font metrics needed.
const textWidth = (s: string) =>
  [...s].reduce((w, c) => w + (/[A-Z]/.test(c) ? 7.6 : /[a-z0-9]/.test(c) ? 6.4 : /[ .:·]/.test(c) ? 3.6 : 7), 0);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function svg(letter: string, tooltip: string, style: "flat" | "dark"): string {
  const label = "PQGRADE";
  const lw = Math.round(textWidth(label) + 14);
  const rw = Math.round(textWidth(letter) + 16);
  const w = lw + rw;
  const color = COLORS[letter] ?? COLORS["?"];
  const font = `font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" font-weight="bold"`;

  if (style === "dark") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${esc(tooltip)}">
<title>${esc(tooltip)}</title>
<rect x=".5" y=".5" width="${w - 1}" height="19" rx="4" fill="#16171a" stroke="#34363c"/>
<g ${font} text-anchor="middle">
<text x="${lw / 2}" y="14" fill="#a5abb5" letter-spacing=".4">${label}</text>
<text x="${lw + rw / 2 - 2}" y="14" fill="${color === COLORS.A ? "#51cf66" : color}">${esc(letter)}</text>
</g></svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${esc(tooltip)}">
<title>${esc(tooltip)}</title>
<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-opacity=".12"/></linearGradient>
<clipPath id="r"><rect width="${w}" height="20" rx="3"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#3b4049"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/><rect width="${w}" height="20" fill="url(#s)"/></g>
<g fill="#fff" text-anchor="middle" ${font}>
<text x="${lw / 2}" y="15" fill="#010101" fill-opacity=".3">${label}</text><text x="${lw / 2}" y="14">${label}</text>
<text x="${lw + rw / 2}" y="15" fill="#010101" fill-opacity=".3">${esc(letter)}</text><text x="${lw + rw / 2}" y="14">${esc(letter)}</text>
</g></svg>`;
}

function respond(body: string, maxAge: number): Response {
  return new Response(body, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      // Short browser cache, longer edge cache. GitHub's camo proxy respects this too.
      "cache-control": `public, max-age=${Math.min(maxAge, 600)}, s-maxage=${maxAge}`,
      "access-control-allow-origin": "*",
    },
  });
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const url = new URL(request.url);
  const style = url.searchParams.get("style") === "dark" ? "dark" : "flat";
  const file = String(params.file);
  if (!file.endsWith(".svg")) return new Response("Not found", { status: 404 });
  const [rawHost, rawPort] = file.slice(0, -4).split(":");
  const host = normalizeHost(rawHost);
  const port = rawPort ? Number(rawPort) : 443;
  if (!host || !ALLOWED_PORTS.has(port)) return respond(svg("?", "PQGRADE: invalid hostname", style), 86400);

  const edge = caches.default;
  const hit = await edge.match(request);
  if (hit) return hit;

  let report: Report | null = await cachedReport(env, host, port);
  if (!report) {
    // Images can't run Turnstile, so badge-triggered probes rely on per-IP limits + caching.
    const ip = request.headers.get("cf-connecting-ip") ?? "local";
    if (await allow(ip, env.RATE_LIMITER)) report = await freshReport(env, host, port).catch(() => null);
  }

  const res = report
    ? respond(svg(report.grade.letter, `PQGRADE ${report.grade.letter} for ${host}: ${report.tls.groupName ?? report.tls.version ?? "classical"}, checked ${report.checkedAt.slice(0, 10)}`, style), 3600)
    : respond(svg("?", `PQGRADE: couldn't check ${host} right now`, style), 300);
  waitUntil(edge.put(request, res.clone()));
  return res;
};
