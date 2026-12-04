import type { HelloResult } from "./tls";
import { ALERTS } from "./tls";

export interface Grade {
  letter: "A" | "B" | "C" | "D" | "F";
  headline: string;
  notes: string[];
}

export function gradeTls(r: HelloResult): Grade {
  const notes: string[] = [];

  if (r.kind === "alert") {
    const name = ALERTS[r.alert!.description] ?? `alert ${r.alert!.description}`;
    return {
      letter: "F",
      headline: `Handshake refused (${name}). Probably no TLS 1.2/1.3 with modern ciphers.`,
      notes: ["The server rejected a standard modern ClientHello."],
    };
  }

  const tls13 = r.versionCode === 0x0304;
  if (!tls13) {
    notes.push(`${r.version} only. Post-quantum key exchange requires TLS 1.3.`);
    notes.push("Enable TLS 1.3 first, then add X25519MLKEM768.");
    return { letter: "D", headline: "Old TLS — your handshake is quantum cooked 🍳", notes };
  }

  notes.push("Certificates are still classical (RSA/ECDSA) everywhere today; nobody's are post-quantum yet.");
  notes.push("NSA CNSA 2.0 expects PQ key exchange for web/cloud by 2025 (preferred) and 2033 (exclusive).");

  if (r.pq && r.kind === "server_hello") {
    return {
      letter: "A",
      headline: `Post-quantum hybrid key exchange (${r.groupName}). Harvest-now-decrypt-later: handled.`,
      notes,
    };
  }
  if (r.pq) {
    notes.unshift("Server supports a PQ group but asked for a retry, which costs an extra round trip.");
    return { letter: "B", headline: `Supports ${r.groupName}, with a retry.`, notes };
  }

  notes.unshift(`Server picked classical ${r.groupName ?? "key exchange"} even though we offered X25519MLKEM768.`);
  return {
    letter: "C",
    headline: "TLS 1.3 but classical key exchange — your handshake is quantum cooked 🍳",
    notes,
  };
}
