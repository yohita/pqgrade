import { ALLOWED_PORTS, normalizeHost, publicAddress } from "../../src/guard";
import { gradeTls } from "../../src/grade";
import { probeTls, probeViaServer } from "../../src/probe";
import type { HelloResult } from "../../src/tls";

interface Env {
  CACHE?: KVNamespace;
  PROBE_URL?: string;
  PROBE_TOKEN?: string;
  TURNSTILE_SECRET?: string;
}

const CACHE_TTL = 3600;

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

  const key = `tls:${host}:${port}`;
  const cached = await env.CACHE?.get(key, "json");
  if (cached) return json({ ...(cached as object), cached: true });

  // TODO: per-IP rate limit (Workers Rate Limiting binding) before probing.
  if (!(await turnstileOk(env, request))) return json({ error: "Bot check failed, please retry" }, 403);

  let address: string;
  try {
    address = await publicAddress(host);
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }

  let tls: HelloResult;
  let via = "edge";
  try {
    tls = await probeTls(address, port, host);
  } catch (edgeErr) {
    // Workers sockets can't reach some destinations (notably Cloudflare's own ranges). Try our own server.
    if (!env.PROBE_URL || !env.PROBE_TOKEN) {
      return json({ error: `Could not probe ${host}:${port}: ${(edgeErr as Error).message}` }, 502);
    }
    try {
      tls = await probeViaServer(env.PROBE_URL, env.PROBE_TOKEN, host, port);
      via = "probe-server";
    } catch (e) {
      return json({ error: `Could not probe ${host}:${port}: ${(e as Error).message}` }, 502);
    }
  }

  const report = { host, port, address, via, tls, grade: gradeTls(tls), checkedAt: new Date().toISOString() };
  await env.CACHE?.put(key, JSON.stringify(report), { expirationTtl: CACHE_TTL });
  return json({ ...report, cached: false });
};
