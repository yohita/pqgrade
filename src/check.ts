// Shared check pipeline used by /api/check, /badge/<host>.svg and per-host page previews.
import { optedOut, publicAddress } from "./guard";
import { gradeTls, type Grade } from "./grade";
import { probeTls, probeViaServer } from "./probe";
import type { RateLimiter } from "./ratelimit";
import type { HelloResult } from "./tls";

export interface Env {
  CACHE?: KVNamespace;
  PROBE_URL?: string;
  PROBE_TOKEN?: string;
  TURNSTILE_SECRET?: string;
  TURNSTILE_SITEKEY?: string;
  RATE_LIMITER?: RateLimiter;
  ASSETS: Fetcher;
}

export interface Report {
  host: string;
  port: number;
  address: string;
  via: string;
  tls: HelloResult;
  grade: Grade;
  checkedAt: string;
}

export const CACHE_TTL = 3600;

export class CheckError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const cacheKey = (host: string, port: number) => `tls:${host}:${port}`;

export async function cachedReport(env: Env, host: string, port: number): Promise<Report | null> {
  return ((await env.CACHE?.get(cacheKey(host, port), "json")) as Report | null) ?? null;
}

/** Probe (edge first, then our own server), grade, and cache. Callers handle rate limiting / bot checks. */
export async function freshReport(env: Env, host: string, port: number): Promise<Report> {
  if (await optedOut(host)) throw new CheckError(403, `${host} has opted out of pqgrade checks.`);

  let address: string;
  try {
    address = await publicAddress(host);
  } catch (e) {
    throw new CheckError(400, (e as Error).message);
  }

  let tls: HelloResult;
  let via = "edge";
  try {
    tls = await probeTls(address, port, host);
  } catch (edgeErr) {
    // Workers sockets can't reach some destinations (notably Cloudflare's own ranges). Try our own server.
    if (!env.PROBE_URL || !env.PROBE_TOKEN) {
      const msg = (edgeErr as Error).message;
      if (/cannot connect to the specified address|HTTP-based service/i.test(msg)) {
        // Workers can't open sockets to Cloudflare's own IP ranges.
        throw new CheckError(502, `${host} is served by Cloudflare, and our Cloudflare-hosted checker can't reach Cloudflare sites directly yet. Try again soon.`);
      }
      throw new CheckError(502, `Could not probe ${host}:${port}: ${msg}`);
    }
    try {
      tls = await probeViaServer(env.PROBE_URL, env.PROBE_TOKEN, host, port);
      via = "probe-server";
    } catch (e) {
      throw new CheckError(502, `Could not probe ${host}:${port}: ${(e as Error).message}`);
    }
  }

  const report: Report = { host, port, address, via, tls, grade: gradeTls(tls), checkedAt: new Date().toISOString() };
  await env.CACHE?.put(cacheKey(host, port), JSON.stringify(report), { expirationTtl: CACHE_TTL });
  return report;
}
