// Report pages: pqgrade.com/<host>[:port]. Serves index.html with per-host title/OG tags so shared links
// unfurl as "github.com gets a C" on LinkedIn/X/Slack. Crawlers don't run JS, so this must be server-side.
import { cachedReport, type Env } from "../src/check";
import { ALLOWED_PORTS, normalizeHost } from "../src/guard";

const STATIC = /\.(css|js|png|svg|ico|txt|json|xml|webmanifest|html)$/i;

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params, next }) => {
  const slug = String(params.page);
  if (STATIC.test(slug)) return next();
  const [rawHost, rawPort] = slug.split(":");
  const host = normalizeHost(rawHost);
  const port = rawPort ? Number(rawPort) : 443;
  if (!host || !ALLOWED_PORTS.has(port)) return next();

  const page = await env.ASSETS.fetch(new URL("/", request.url));
  const report = await cachedReport(env, host, port).catch(() => null);
  const label = port === 443 ? host : `${host}:${port}`;
  const url = `https://pqgrade.com/${label}`;
  const title = report
    ? `${label} gets ${report.grade.letter === "A" ? "an" : "a"} ${report.grade.letter} for post-quantum TLS — pqgrade`
    : `Is ${label} post-quantum ready? — pqgrade`;
  const description = report
    ? report.grade.headline
    : `Check whether ${label} negotiates post-quantum (ML-KEM hybrid) TLS key exchange.`;

  const setContent = (value: string) => ({ element: (el: Element) => { el.setAttribute("content", value); } });
  return new HTMLRewriter()
    .on("title", { element: (el) => { el.setInnerContent(title); } })
    .on('meta[name="description"]', setContent(description))
    .on('meta[property="og:title"]', setContent(title))
    .on('meta[property="og:description"]', setContent(description))
    .on('meta[property="og:url"]', setContent(url))
    .on('link[rel="canonical"]', { element: (el) => { el.setAttribute("href", url); } })
    .transform(new Response(page.body, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
    }));
};
