"""Build public/data/state.json (the "state of the web" infographic) from a scan results file.

Run after a scan:  python3 scripts/site-data.py scan/results-YYYY-MM-DD.json
"""
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else sorted((ROOT / "scan").glob("results-*.json"))[-1]
rows = json.loads(src.read_text())
date = src.stem.removeprefix("results-")

# Household names to call out. Only those present in the scan are shown, with their real result.
NOTABLE = [
    "google.com", "youtube.com", "facebook.com", "apple.com", "microsoft.com", "linkedin.com",
    "chatgpt.com", "whatsapp.com", "zoom.us", "paypal.com", "spotify.com", "x.com", "reddit.com", "nytimes.com",
    "amazon.com", "wikipedia.org", "netflix.com", "github.com", "office.com", "bing.com", "azure.com",
    "stripe.com", "slack.com", "yahoo.com", "imdb.com", "samsung.com", "baidu.com",
]

ok = [r for r in rows if r["ok"]]
pq = [r for r in ok if r["pq"]]
tiers = []
for label, n in (("Top 10", 10), ("Top 100", 100), ("Top 1,000", 1000)):
    t = [r for r in ok if r["rank"] <= n]
    tiers.append({"label": label, "reachable": len(t), "pq": sum(r["pq"] for r in t)})

groups = Counter(r["group"] or "TLS 1.2 (unreported)" for r in ok)
by_domain = {r["domain"]: r for r in ok}
notable = [
    {"host": d, "grade": by_domain[d]["grade"], "group": by_domain[d]["group"], "rank": by_domain[d]["rank"]}
    for d in NOTABLE if d in by_domain
]

state = {
    "date": date,
    "source": "Tranco top 1,000",
    "scanned": len(rows),
    "reachable": len(ok),
    "pq": len(pq),
    "tls13": sum(r["version"] == "TLS 1.3" for r in ok),
    "grades": dict(Counter(r["grade"] for r in ok)),
    "groups": [{"name": k, "count": v} for k, v in groups.most_common()],
    "tiers": tiers,
    "notable": notable,
}
out = ROOT / "public" / "data" / "state.json"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(state, indent=2) + "\n")
print(out, f"{len(pq)}/{len(ok)} pq")
