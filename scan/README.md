# Top-sites scans

Each scan grades the top N domains of a [Tranco list](https://tranco-list.eu/) with one TLS ClientHello
per site (Go `crypto/tls`, offering X25519MLKEM768 + X25519), trying the apex first and then `www.`.
Hosts with a `pqgrade-optout=1` TXT record are skipped.

| File | What |
| --- | --- |
| `summary-YYYY-MM-DD.md` | Headline numbers, grades, negotiated groups, highest-ranked classical sites |
| `results-YYYY-MM-DD.json` | One row per domain |
| `data/tranco-<ID>-top1000.csv` | The input list |

**Caveats.** One vantage point on one day. Large sites can answer differently by region or edge, and
~23% of top domains are API/CDN/tracking names with no web server on the apex or `www`.
Re-run before quoting numbers, and spot-check any site you name.

## Attribution

Domain ranking from the Tranco list, list ID `94LV2` (generated 2026-12-03), available at
https://tranco-list.eu/list/94LV2/1000000.

> Victor Le Pochat, Tom Van Goethem, Samaneh Tajalizadehkhoob, Maciej Korczyński, and Wouter Joosen.
> "Tranco: A Research-Oriented Top Sites Ranking Hardened Against Manipulation."
> *Proceedings of the 26th Annual Network and Distributed System Security Symposium (NDSS 2019)*.
