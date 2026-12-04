# Security and abuse

## What pqgrade sends to your server

When someone checks a host, pqgrade opens one TCP connection to port 443 or 8443 (or 22 for SSH checks)
and sends **a single TLS ClientHello** (or, for SSH, a version banner). It reads the server's first reply
to learn which TLS version and key-exchange group were chosen, then closes the connection. It never completes
a handshake, sends application data, or tries to authenticate. Results are cached for about an hour, so
repeated checks of the same host don't reach it again.

Probes come from Cloudflare Workers and, for some targets, from one server we run. Both send a
recognisable ClientHello offering `X25519MLKEM768`; SSH checks identify as `SSH-2.0-pqgrade_probe`.

## Opting out

To exclude a hostname from checks, badges and scans, add a DNS TXT record on that exact hostname:

```
example.com.  TXT  "pqgrade-optout=1"
```

It takes effect on the next check, once any cached result (up to an hour) expires. No email needed,
but you can also write to **security@pqgrade.com** from an address at that domain.

## Reporting a vulnerability

Please report vulnerabilities in pqgrade itself (for example an SSRF bypass, a way to reach private
addresses, or a way to amplify traffic) privately to **security@pqgrade.com** rather than in a public issue.
We aim to reply within 3 working days. There is no bug bounty, but we will credit you if you want.

Out of scope: rate limits on the public API, the content of grades for third-party sites, and findings
that need a compromised Cloudflare account.
