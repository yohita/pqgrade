// Abuse guardrails: hostname validation, DNS resolution, and private/reserved IP blocking (SSRF).

export const ALLOWED_PORTS = new Set([443, 8443]);

const HOST_RE = /^(?=.{1,253}$)(?!-)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;

export function normalizeHost(input: string): string | null {
  const h = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:?#].*$/, "").replace(/\.$/, "");
  return HOST_RE.test(h) ? h : null;
}

/** Resolve A/AAAA via DNS-over-HTTPS. Returns every address so we can refuse if ANY is private. */
export async function resolve(host: string): Promise<{ v4: string[]; v6: string[] }> {
  const q = async (type: "A" | "AAAA") => {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
      headers: { accept: "application/dns-json" },
    });
    if (!res.ok) throw new Error(`DNS lookup failed (${res.status})`);
    const j = (await res.json()) as { Answer?: { type: number; data: string }[] };
    const want = type === "A" ? 1 : 28;
    return (j.Answer ?? []).filter((a) => a.type === want).map((a) => a.data);
  };
  const [v4, v6] = await Promise.all([q("A"), q("AAAA")]);
  return { v4, v6 };
}

function v4ToInt(ip: string): number | null {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];

export function isBlockedV4(ip: string): boolean {
  const n = v4ToInt(ip);
  if (n === null) return true;
  return V4_BLOCKED.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((v4ToInt(base)! & mask) >>> 0);
  });
}

export function isBlockedV6(ip: string): boolean {
  const s = ip.toLowerCase();
  if (s === "::" || s === "::1") return true;
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedV4(mapped[1]);
  const first = parseInt(s.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (s.startsWith("2001:db8:") || s.startsWith("64:ff9b:") || s.startsWith("100::")) return true;
  if (s.startsWith("2002:")) return true; // 6to4 can embed private v4
  return false;
}

/** Site owners can opt out of checks and badges with a TXT record `pqgrade-optout=1` on the hostname. */
export async function optedOut(host: string): Promise<boolean> {
  const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=TXT`, {
    headers: { accept: "application/dns-json" },
  });
  if (!res.ok) return false;
  const j = (await res.json()) as { Answer?: { type: number; data: string }[] };
  return (j.Answer ?? []).some((a) => a.type === 16 && a.data.replace(/"/g, "").trim() === "pqgrade-optout=1");
}

/** Pick a public address to connect to; throws if the name resolves to anything private. */
export async function publicAddress(host: string): Promise<string> {
  const { v4, v6 } = await resolve(host);
  if (v4.length + v6.length === 0) throw new Error("Hostname does not resolve");
  if (v4.some(isBlockedV4) || v6.some(isBlockedV6)) throw new Error("Hostname resolves to a private or reserved address");
  return v4[0] ?? v6[0];
}
