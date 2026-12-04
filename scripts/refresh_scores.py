"""Refresh model scores in data/scores.json from sources that publish machine-readable data.

    py scripts/refresh_scores.py           # update the file and print what changed
    py scripts/refresh_scores.py --check   # only print what would change
    py scripts/refresh_scores.py --all     # also backfill older models we skipped so far

Sources:
  * ARC Prize leaderboard (arcprize.org/media/data): ARC-AGI-1 and -2 semi-private eval.
  * Epoch AI Benchmarking Hub (epoch.ai/data/benchmarks.csv, CC BY 4.0): SimpleQA Verified.

What it touches:
  * Entries that came from these same sources get their score and date updated.
  * New models are added when they were released after the newest model we already list for
    that benchmark (so new releases show up without flooding the ladder with every old mini
    model). --all adds every model.
  * Each model keeps its best configuration (High / Max / ...), same as the hand-entered data.
  * Hand-entered entries, Kaggle SimpleQA numbers and our estimates are never touched.
    Kaggle's leaderboard has no public data file, so those stay manual.
"""
import argparse
import csv
import io
import json
import pathlib
import re
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCORES = ROOT / "data" / "scores.json"
UA = {"User-Agent": "meatbench-refresh/1.0"}

ARC_URL = "https://arcprize.org/media/data/"
ARC_SOURCE = "https://arcprize.org/leaderboard"
ARC_SETTING = "ARC Prize semi-private eval"
ARC_SETS = {"v1_Semi_Private": "arc1", "v2_Semi_Private": "arc2"}
ARC_TYPES = {"CoT", "Base LLM"}  # plain models, not custom competition systems

EPOCH_URL = "https://epoch.ai/data/benchmarks.csv"
EPOCH_SOURCE = "https://epoch.ai/benchmarks/simple-qa-verified"
EPOCH_SETTING = "SimpleQA Verified (Epoch AI run)"
EPOCH_NOTE = "SimpleQA Verified: Google's cleaned 1,000-question subset of SimpleQA. Close to, but not identical with, the original set."

ORG_ALIASES = {"Google DeepMind": "Google", "Meta AI": "Meta", "xAI": "xAI"}


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()


def base_name(name):
    """'DeepSeek V4.1 Flash 1017 (Max)' -> 'DeepSeek V4.1 Flash': drops the config and snapshot tag."""
    name = re.sub(r"\s*\([^)]*\)\s*$", "", name).strip()
    return re.sub(r"\s+(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])$", "", name)


def pct(x):
    """0.9125 -> 91.3 (round half up, like the numbers on the leaderboards)."""
    return int(float(x) * 1000 + 0.5) / 10


def best_by_model(rows):
    """rows: dicts with model/org/released/score. Keeps each model's best score."""
    best = {}
    for r in rows:
        k = r["model"]
        if k not in best or r["score"] > best[k]["score"]:
            best[k] = r
    return best


def arc_rows():
    models = {m["id"]: m for m in json.loads(fetch(ARC_URL + "models.json"))}
    out = {b: [] for b in ARC_SETS.values()}
    for e in json.loads(fetch(ARC_URL + "evaluations.json")):
        bench = ARC_SETS.get(e.get("datasetId"))
        m = models.get(e.get("modelId"))
        if not bench or not m or not e.get("display") or e.get("score") is None:
            continue
        if m.get("modelType") not in ARC_TYPES or not m.get("modelReleaseDate"):
            continue
        out[bench].append({
            "model": base_name(m["displayName"]),
            "org": m.get("providerId") or "",
            "released": m["modelReleaseDate"][:10],
            "score": pct(e["score"]),
        })
    return {b: best_by_model(rs) for b, rs in out.items()}


def epoch_rows():
    csv.field_size_limit(10**9)
    text = fetch(EPOCH_URL).decode("utf-8")
    rows = []
    for r in csv.DictReader(io.StringIO(text)):
        if r.get("task") != "SimpleQA Verified" or not r.get("best_score"):
            continue
        released = r.get("Version release date") or r.get("Publication date") or ""
        if not re.match(r"\d{4}-\d{2}-\d{2}", released):
            continue
        rows.append({
            "model": base_name(r["Model"]),
            "org": r.get("Organization", "").split(",")[0].strip(),
            "released": released[:10],
            "score": pct(r["best_score"]),
        })
    return {"simpleqa": best_by_model(rows)}


def merge(data, fresh, source, setting, note, add_all):
    """Returns a list of human-readable change lines and mutates data['scores']."""
    scores = data["scores"]
    known_org = {base_name(e["model"]): e["org"] for e in scores}
    changes = []
    for bench, models in fresh.items():
        ours = [e for e in scores if e["benchmark"] == bench]
        mine = {base_name(e["model"]): e for e in ours if e.get("source") == source}
        listed = {base_name(e["model"]) for e in ours}
        newest = max((e["released"] for e in ours), default="0000")
        for name, r in sorted(models.items(), key=lambda kv: kv[1]["released"]):
            if name in mine:
                e = mine[name]
                if abs(e["score"] - r["score"]) >= 0.05 or e["released"] != r["released"]:
                    changes.append(f"  ~ {bench:9} {name}: {e['score']} -> {r['score']}" + (f" (released {e['released']} -> {r['released']})" if e["released"] != r["released"] else ""))
                    e["score"], e["released"] = r["score"], r["released"]
                continue
            if name in listed:
                continue  # we have this model from another source (paper, Kaggle, estimate)
            if not add_all and r["released"] <= newest:
                continue
            org = known_org.get(name) or ORG_ALIASES.get(r["org"], r["org"])
            entry = {"benchmark": bench, "model": name, "org": org, "released": r["released"], "score": r["score"],
                     "setting": setting, "source": source, "verified": True}
            if note:
                entry["note"] = note
            scores.append(entry)
            changes.append(f"  + {bench:9} {name} ({org}, {r['released']}): {r['score']}")
    return changes


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="print changes without writing")
    ap.add_argument("--all", action="store_true", help="also add older models not listed yet")
    args = ap.parse_args()

    data = json.loads(SCORES.read_text(encoding="utf-8"))
    changes = []
    for label, get, source, setting, note in [
        ("ARC Prize", arc_rows, ARC_SOURCE, ARC_SETTING, None),
        ("Epoch AI SimpleQA Verified", epoch_rows, EPOCH_SOURCE, EPOCH_SETTING, EPOCH_NOTE),
    ]:
        try:
            fresh = get()
        except Exception as exc:  # one source down shouldn't block the other
            print(f"{label}: could not fetch ({exc})", file=sys.stderr)
            continue
        found = merge(data, fresh, source, setting, note, args.all)
        print(f"{label}: {len(found)} change(s)")
        changes += found

    print("\n".join(changes) if changes else "Already up to date.")
    if changes and not args.check:
        data["scores"].sort(key=lambda e: (list(data["benchmarks"]).index(e["benchmark"]) if e["benchmark"] in data["benchmarks"] else 99, e["released"], e["model"]))
        SCORES.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Wrote {SCORES.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
