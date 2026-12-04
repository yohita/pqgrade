import { CheckError, cachedReport, freshReport, type Env } from "../../src/check";
import { ALLOWED_PORTS, normalizeHost } from "../../src/guard";
import { allow } from "../../src/ratelimit";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": status === 200 ? "public, max-age=300" : "no-store" },
  });

async function turnstileOk(env: Env, request: Request): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true; // not enforced until configured
  const token = request.headers.get("cf-turnstile-response");
  if (!token) return false;
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({
      secret: env.TURNSTILE_SECRET,
      response: token,
      remoteip: request.headers.get("cf-connecting-ip") ?? "",
    }),
  });
  return ((await res.json()) as { success: boolean }).success;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const host = normalizeHost(url.searchParams.get("host") ?? "");
  const port = Number(url.searchParams.get("port") ?? 443);
  if (!host) return json({ error: "Enter a valid public hostname, like example.com" }, 400);
  if (!ALLOWED_PORTS.has(port)) return json({ error: "Only ports 443 and 8443 are allowed" }, 400);

  const cached = await cachedReport(env, host, port);
  if (cached) return json({ ...cached, cached: true });

  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  if (!(await allow(ip, env.RATE_LIMITER))) return json({ error: "Too many checks, slow down a little and try again in a minute." }, 429);
  if (!(await turnstileOk(env, request))) return json({ error: "Bot check failed, please retry." }, 403);

  try {
    return json({ ...(await freshReport(env, host, port)), cached: false });
  } catch (e) {
    if (e instanceof CheckError) return json({ error: e.message }, e.status);
    throw e;
  }
};
