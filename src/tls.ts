// Hand-built TLS ClientHello + ServerHello/HelloRetryRequest parser.
// We only need the plaintext part of the handshake: which version and key-exchange group the server picks.
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";

export const GROUPS: Record<number, string> = {
  0x11ec: "X25519MLKEM768",
  0x11eb: "SecP256r1MLKEM768",
  0x11ed: "SecP384r1MLKEM1024",
  0x6399: "X25519Kyber768Draft00",
  0x001d: "X25519",
  0x0017: "secp256r1",
  0x0018: "secp384r1",
  0x0019: "secp521r1",
  0x001e: "X448",
};
export const PQ_GROUPS = new Set([0x11ec, 0x11eb, 0x11ed, 0x6399]);

const VERSIONS: Record<number, string> = { 0x0304: "TLS 1.3", 0x0303: "TLS 1.2", 0x0302: "TLS 1.1", 0x0301: "TLS 1.0" };

// SHA-256("HelloRetryRequest"), RFC 8446 §4.1.3
const HRR_RANDOM = hex("cf21ad74e59a6111be1d8c021e65b891c2a211167bbb8c5e079e09e2c8a8339c");

function hex(s: string): Uint8Array {
  return Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
}
const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u24 = (n: number) => [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function concat(...parts: (Uint8Array | number[])[]): Uint8Array {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const vec16 = (...parts: (Uint8Array | number[])[]) => { const b = concat(...parts); return concat(u16(b.length), b); };
const vec8 = (...parts: (Uint8Array | number[])[]) => { const b = concat(...parts); return concat([b.length], b); };
const ext = (type: number, ...body: (Uint8Array | number[])[]) => concat(u16(type), vec16(...body));

/** A real X25519 public key. Raw random bytes aren't safe: strict stacks (e.g. Windows Schannel)
 *  reject non-canonical points with illegal_parameter. */
async function x25519PublicKey(): Promise<Uint8Array> {
  const kp = (await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
  return new Uint8Array((await crypto.subtle.exportKey("raw", kp.publicKey)) as ArrayBuffer);
}

export async function buildClientHello(serverName: string | null): Promise<Uint8Array> {
  // X25519MLKEM768 key share = ML-KEM-768 encapsulation key (1184) || X25519 public key (32).
  // Both halves must be valid keys or servers reject the hello. Like browsers, reuse the X25519 key for both shares.
  const { publicKey: mlkemEk } = ml_kem768.keygen();
  const x25519 = await x25519PublicKey();

  const cipherSuites = [
    0x1301, 0x1302, 0x1303,                    // TLS 1.3
    0xc02b, 0xc02f, 0xc02c, 0xc030, 0xcca9, 0xcca8, // TLS 1.2 ECDHE, so 1.2-only servers still answer
  ].flatMap(u16);

  const exts: Uint8Array[] = [];
  if (serverName) {
    const name = new TextEncoder().encode(serverName);
    exts.push(ext(0x0000, vec16([0x00], vec16(name))));                 // server_name
  }
  exts.push(
    ext(0x000a, vec16([0x11ec, 0x001d, 0x0017, 0x0018].flatMap(u16))), // supported_groups
    ext(0x000b, vec8([0x00])),                                          // ec_point_formats
    ext(0x000d, vec16([0x0403, 0x0804, 0x0401, 0x0503, 0x0805, 0x0501, 0x0806, 0x0601, 0x0807].flatMap(u16))), // signature_algorithms
    ext(0x0010, vec16(vec8(new TextEncoder().encode("h2")), vec8(new TextEncoder().encode("http/1.1")))), // ALPN
    ext(0x0017),                                                        // extended_master_secret
    ext(0xff01, [0x00]),                                                // renegotiation_info
    ext(0x002b, vec8([0x0304, 0x0303].flatMap(u16))),                   // supported_versions
    ext(0x002d, vec8([0x01])),                                          // psk_key_exchange_modes: psk_dhe_ke
    ext(0x0033, vec16(                                                  // key_share
      u16(0x11ec), vec16(mlkemEk, x25519),
      u16(0x001d), vec16(x25519),
    )),
  );

  const body = concat(
    u16(0x0303), rand(32),   // legacy_version, random
    vec8(rand(32)),          // legacy_session_id (middlebox compat)
    vec16(cipherSuites),
    vec8([0x00]),            // compression: null
    vec16(...exts),
  );
  const handshake = concat([0x01], u24(body.length), body);
  return concat([0x16, 0x03, 0x01], u16(handshake.length), handshake);
}

export interface HelloResult {
  kind: "server_hello" | "hello_retry_request" | "alert";
  version?: string;
  versionCode?: number;
  group?: number;
  groupName?: string;
  pq?: boolean;
  cipherSuite?: number;
  alert?: { level: number; description: number };
}

/** Returns a result once enough bytes are buffered, or null if more data is needed. Throws on garbage. */
export function parseServerResponse(buf: Uint8Array): HelloResult | null {
  if (buf.length < 5) return null;
  const type = buf[0];
  const recLen = (buf[3] << 8) | buf[4];
  if (type === 0x15) { // alert
    if (buf.length < 7) return null;
    return { kind: "alert", alert: { level: buf[5], description: buf[6] } };
  }
  if (type !== 0x16) throw new Error(`Not a TLS server (record type 0x${type.toString(16)})`);
  if (buf.length < 5 + 4) return null;
  // ServerHello is always the first handshake message and in practice fits in the first record.
  const hsType = buf[5];
  const hsLen = (buf[6] << 16) | (buf[7] << 8) | buf[8];
  if (hsType !== 0x02) throw new Error(`Unexpected handshake message ${hsType}`);
  if (buf.length < 9 + hsLen || recLen < 4 + hsLen) return null;

  const m = buf.subarray(9, 9 + hsLen);
  let p = 0;
  const legacyVersion = (m[p] << 8) | m[p + 1]; p += 2;
  const random = m.subarray(p, p + 32); p += 32;
  const sidLen = m[p]; p += 1 + sidLen;
  const cipherSuite = (m[p] << 8) | m[p + 1]; p += 2;
  p += 1; // compression

  const isHrr = random.every((b, i) => b === HRR_RANDOM[i]);
  let versionCode = legacyVersion;
  let group: number | undefined;

  if (p + 2 <= m.length) {
    const extEnd = p + 2 + ((m[p] << 8) | m[p + 1]);
    p += 2;
    while (p + 4 <= extEnd) {
      const et = (m[p] << 8) | m[p + 1];
      const el = (m[p + 2] << 8) | m[p + 3];
      const d = m.subarray(p + 4, p + 4 + el);
      if (et === 0x002b && el >= 2) versionCode = (d[0] << 8) | d[1];
      if (et === 0x0033 && el >= 2) group = (d[0] << 8) | d[1]; // ServerHello: KeyShareEntry; HRR: selected_group
      p += 4 + el;
    }
  }

  return {
    kind: isHrr ? "hello_retry_request" : "server_hello",
    versionCode,
    version: VERSIONS[versionCode] ?? `0x${versionCode.toString(16)}`,
    group,
    groupName: group === undefined ? undefined : GROUPS[group] ?? `0x${group.toString(16)}`,
    pq: group !== undefined && PQ_GROUPS.has(group),
    cipherSuite,
  };
}

export const ALERTS: Record<number, string> = {
  40: "handshake_failure", 47: "illegal_parameter", 50: "decode_error",
  70: "protocol_version", 71: "insufficient_security", 80: "internal_error", 112: "unrecognized_name",
};
