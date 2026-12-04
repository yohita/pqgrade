// pqgrade fallback probe for our own server (Node.js 22+).
// The Worker calls this when Workers sockets can't reach a target, which is every Cloudflare-hosted site.
// It reuses the exact ClientHello builder/parser and SSRF guard the Worker uses (src/tls.ts, src/guard.ts).
//
//   GET /v1/tls?host=example.com&port=443   Authorization: Bearer $PROBE_TOKEN
//   GET /v1/ssh?host=example.com&port=22    Authorization: Bearer $PROBE_TOKEN
//   GET /healthz
//
// Build: npm run build:probe  ->  probe-node/dist/server.mjs (single file, no node_modules needed)
// Run:   PROBE_TOKEN=... node probe-node/dist/server.mjs
import { createServer, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { timingSafeEqual } from "node:crypto";
import { normalizeHost, optedOut, publicAddress } from "../src/guard";
import { buildClientHello, parseServerResponse, type HelloResult } from "../src/tls";

const TOKEN = process.env.PROBE_TOKEN ?? "";
const [BIND_HOST, BIND_PORT] = (process.env.PROBE_ADDR ?? "127.0.0.1:18787").split(":");
const TIMEOUT_MS = 5000;
const MAX_CONCURRENT = 32;
const TLS_PORTS = new Set([443, 8443]);
const SSH_PQ = new Set(["mlkem768x25519-sha256", "sntrup761x25519-sha512", "sntrup761x25519-sha512@openssh.com"]);

if (!TOKEN) {
  console.error("PROBE_TOKEN must be set");
  process.exit(1);
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Open a TCP connection, send `hello`, and feed received bytes to `parse` until it returns a result. */
function exchange<T>(address: string, port: number, hello: Uint8Array | null, parse: (buf: Buffer) => T | null): Promise<T> {
  return new Promise((resolve, reject) => {
    const sock = connect({ host: address, port, timeout: TIMEOUT_MS });
    let buf = Buffer.alloc(0);
    const done = (err: Error | null, val?: T) => {
      sock.destroy();
      err ? reject(err) : resolve(val as T);
    };
    const timer = setTimeout(() => done(new Error("Probe timed out")), TIMEOUT_MS);
    sock.once("connect", () => hello && sock.write(hello));
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > 64 * 1024) return done(new Error("Response too large"));
      try {
        const out = parse(buf);
        if (out !== null) {
          clearTimeout(timer);
          done(null, out);
        }
      } catch (e) {
        clearTimeout(timer);
        done(e as Error);
      }
    });
    sock.once("timeout", () => { clearTimeout(timer); done(new Error("Connection timed out")); });
    sock.once("error", (e) => { clearTimeout(timer); done(e); });
    sock.once("end", () => { clearTimeout(timer); done(new Error("Server closed the connection without answering")); });
  });
}

async function probeTls(host: string, port: number): Promise<HelloResult> {
  const address = await publicAddress(host);
  const hello = await buildClientHello(host);
  return exchange(address, port, hello, (b) => parseServerResponse(new Uint8Array(b.buffer, b.byteOffset, b.length)));
}

interface SshResult { banner: string; kexAlgorithms: string[]; hostKeyAlgorithms: string[]; pq: boolean; pqAlgorithms: string[] }

/** Exchange banners and read the server's KEXINIT (it lists every kex it supports). We never send our own KEXINIT. */
async function probeSsh(host: string, port: number): Promise<SshResult> {
  const address = await publicAddress(host);
  return exchange(address, port, new TextEncoder().encode("SSH-2.0-pqgrade_probe\r\n"), (b) => {
    // Banner line(s) first; servers may send other text lines before "SSH-" (RFC 4253 §4.2).
    let off = 0;
    let banner = "";
    while (!banner) {
      const nl = b.indexOf(10, off);
      if (nl < 0) return null;
      const line = b.subarray(off, nl).toString("latin1").replace(/\r$/, "");
      off = nl + 1;
      if (line.startsWith("SSH-")) banner = line;
      if (off > 8192) throw new Error("Not an SSH server");
    }
    if (b.length < off + 5) return null;
    const pktLen = b.readUInt32BE(off);
    const pad = b[off + 4];
    if (pktLen < 17 || pktLen > 35000) throw new Error("Bad SSH packet length");
    if (b.length < off + 4 + pktLen) return null;
    const payload = b.subarray(off + 5, off + 4 + pktLen - pad);
    if (payload[0] !== 20) throw new Error("Expected KEXINIT");
    let p = 17; // msg type + 16-byte cookie
    const nameList = () => {
      const n = payload.readUInt32BE(p);
      const s = payload.subarray(p + 4, p + 4 + n).toString("latin1");
      p += 4 + n;
      return s ? s.split(",") : [];
    };
    const kex = nameList();
    const hostKeys = nameList();
    const pqAlgorithms = kex.filter((k) => SSH_PQ.has(k));
    return { banner, kexAlgorithms: kex, hostKeyAlgorithms: hostKeys, pq: pqAlgorithms.length > 0, pqAlgorithms };
  });
}

function authorized(header: string | undefined): boolean {
  const a = Buffer.from(header ?? "");
  const b = Buffer.from(`Bearer ${TOKEN}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

let active = 0;

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://probe");
  if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
  if (url.pathname === "/healthz") return send(res, 200, { ok: true });
  if (url.pathname !== "/v1/tls" && url.pathname !== "/v1/ssh") return send(res, 404, { error: "not found" });
  if (!authorized(req.headers.authorization)) return send(res, 401, { error: "unauthorized" });

  const ssh = url.pathname === "/v1/ssh";
  const host = normalizeHost(url.searchParams.get("host") ?? "");
  const port = Number(url.searchParams.get("port") ?? (ssh ? 22 : 443));
  if (!host) return send(res, 400, { error: "invalid hostname" });
  if (ssh ? port !== 22 : !TLS_PORTS.has(port)) return send(res, 400, { error: "port not allowed" });
  if (active >= MAX_CONCURRENT) return send(res, 503, { error: "busy, try again" });

  active++;
  const started = Date.now();
  try {
    if (await optedOut(host)) throw new HttpError(403, `${host} has opted out of pqgrade checks.`);
    const result = ssh ? await probeSsh(host, port) : await probeTls(host, port);
    send(res, 200, result);
    console.log(`${url.pathname} ${host}:${port} ok ${Date.now() - started}ms`);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : /private|reserved|resolve/i.test((e as Error).message) ? 400 : 502;
    send(res, status, { error: (e as Error).message });
    console.log(`${url.pathname} ${host}:${port} ${status} ${(e as Error).message}`);
  } finally {
    active--;
  }
}).listen(Number(BIND_PORT), BIND_HOST, () => console.log(`pqgrade-probe (node) listening on ${BIND_HOST}:${BIND_PORT}`));
