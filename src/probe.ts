import { connect } from "cloudflare:sockets";
import { buildClientHello, parseServerResponse, type HelloResult } from "./tls";

export const TIMEOUT_MS = 5000;

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** Send one ClientHello from the Worker and read the server's first flight. */
export async function probeTls(address: string, port: number, sni: string): Promise<HelloResult> {
  const socket = connect({ hostname: address, port }, { secureTransport: "off", allowHalfOpen: false });
  try {
    return await withTimeout((async () => {
      await socket.opened;
      const writer = socket.writable.getWriter();
      await writer.write(await buildClientHello(sni));
      writer.releaseLock();

      const reader = socket.readable.getReader();
      let buf = new Uint8Array(0);
      while (buf.length < 64 * 1024) {
        const { value, done } = await reader.read();
        if (done) throw new Error("Server closed the connection without answering");
        const next = new Uint8Array(buf.length + value.length);
        next.set(buf);
        next.set(value, buf.length);
        buf = next;
        const parsed = parseServerResponse(buf);
        if (parsed) return parsed;
      }
      throw new Error("ServerHello too large");
    })(), TIMEOUT_MS, "TLS probe");
  } finally {
    socket.close().catch(() => {});
  }
}

/** Fallback: ask the Go probe on our own server (used when Workers can't reach the target, e.g. Cloudflare IPs). */
export async function probeViaServer(probeUrl: string, token: string, host: string, port: number): Promise<HelloResult> {
  const url = new URL("/v1/tls", probeUrl);
  url.searchParams.set("host", host);
  url.searchParams.set("port", String(port));
  const res = await withTimeout(fetch(url, { headers: { authorization: `Bearer ${token}` } }), TIMEOUT_MS + 2000, "Fallback probe");
  const j = (await res.json()) as HelloResult & { error?: string };
  if (!res.ok || j.error) throw new Error(j.error ?? `Fallback probe failed (${res.status})`);
  return j;
}
