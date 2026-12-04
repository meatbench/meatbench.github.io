"""Fetch the benchmark datasets Meatbench ships, from their official sources.

Only openly licensed datasets whose content was written by the dataset authors
themselves are fetched (no scraped third-party material):

  - GSM8K          openai/grade-school-math   MIT
  - ARC-AGI-1      fchollet/ARC-AGI           Apache-2.0 (evaluation set only)
  - ARC-AGI-2      arcprize/ARC-AGI-2         Apache-2.0 (evaluation set only)
  - BIG-Bench Hard suzgunmirac/BIG-Bench-Hard MIT (derived from google/BIG-bench, Apache-2.0)
  - HumanEval      openai/human-eval          MIT
  - SimpleQA       openai/simple-evals        MIT
  - IFEval         google-research/google-research (instruction_following_eval)  Apache-2.0

Plus the Pyodide runtime (MPL-2.0) and two OFL fonts from google/fonts, all
self-hosted so the site makes no third-party requests.

Each dataset is pinned to the commit it was fetched at, and its license text is
saved next to the data (data/licenses/). See data/NOTICE.md.

Standard library only. Run from the meatbench folder:

    py scripts/fetch_datasets.py
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

# Hard cap for the whole project folder (the user asked for ~10 GB max).
MAX_PROJECT_BYTES = 10 * 1024**3
# Per-file sanity cap: nothing we fetch should be anywhere near this.
MAX_FILE_BYTES = 5 * 1024**2

UA = {"User-Agent": "meatbench-dataset-fetch"}


def get(url: str, max_bytes: int = MAX_FILE_BYTES) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as resp:
        body = resp.read(max_bytes + 1)
    if len(body) > max_bytes:
        raise RuntimeError(f"{url} is larger than {max_bytes} bytes; refusing")
    return body


def get_json(url: str):
    return json.loads(get(url))


def head_commit(repo: str) -> str:
    return get_json(f"https://api.github.com/repos/{repo}/commits/HEAD")["sha"]


def project_size() -> int:
    total = 0
    for dirpath, _, files in os.walk(ROOT):
        for f in files:
            try:
                total += (Path(dirpath) / f).stat().st_size
            except OSError:
                pass
    return total


def write(path: Path, data: bytes | str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, str):
        path.write_text(data, encoding="utf-8")
    else:
        path.write_bytes(data)


def fetch_gsm8k() -> dict:
    repo = "openai/grade-school-math"
    sha = head_commit(repo)
    raw = f"https://raw.githubusercontent.com/{repo}/{sha}"
    lines = get(f"{raw}/grade_school_math/data/test.jsonl").decode("utf-8").splitlines()

    items = []
    for i, line in enumerate(lines):
        if not line.strip():
            continue
        row = json.loads(line)
        solution, _, final = row["answer"].rpartition("####")
        answer = final.strip().replace(",", "")
        # Drop the calculator annotations like <<48/2=24>> from the worked solution.
        solution = re.sub(r"<<[^>]*>>", "", solution).strip()
        items.append({"id": f"gsm8k-test-{i}", "q": row["question"], "a": answer, "sol": solution})

    write(DATA / "gsm8k" / "test.json", json.dumps(items, ensure_ascii=False, separators=(",", ":")))
    write(DATA / "licenses" / "gsm8k-LICENSE.txt", get(f"{raw}/LICENSE"))
    return {"repo": repo, "commit": sha, "items": len(items)}


def fetch_arc(repo: str = "fchollet/ARC-AGI", out: str = "arc", license_name: str = "arc-agi-LICENSE.txt") -> dict:
    sha = head_commit(repo)
    listing = get_json(f"https://api.github.com/repos/{repo}/contents/data/evaluation?ref={sha}")
    names = sorted(e["name"] for e in listing if e["name"].endswith(".json"))
    raw = f"https://raw.githubusercontent.com/{repo}/{sha}"

    def one(name: str):
        body = get(f"{raw}/data/evaluation/{name}")
        task = json.loads(body)
        write(DATA / out / "tasks" / name, body)
        grids = [g for pair in task["train"] + task["test"] for g in (pair["input"], pair.get("output", []))]
        max_side = max((max(len(g), len(g[0]) if g else 0) for g in grids if g), default=0)
        return {"id": name[:-5], "tests": len(task["test"]), "maxSide": max_side}

    with ThreadPoolExecutor(max_workers=8) as pool:
        index = list(pool.map(one, names))

    write(DATA / out / "index.json", json.dumps(index, separators=(",", ":")))
    write(DATA / "licenses" / license_name, get(f"{raw}/LICENSE"))
    return {"repo": repo, "commit": sha, "items": len(index)}


def fetch_bbh() -> dict:
    repo = "suzgunmirac/BIG-Bench-Hard"
    sha = head_commit(repo)
    listing = get_json(f"https://api.github.com/repos/{repo}/contents/bbh?ref={sha}")
    raw = f"https://raw.githubusercontent.com/{repo}/{sha}"
    tasks = {}
    for e in sorted(listing, key=lambda e: e["name"]):
        if not e["name"].endswith(".json"):
            continue
        name = e["name"][:-5]
        examples = json.loads(get(f"{raw}/bbh/{e['name']}"))["examples"]
        tasks[name] = [{"q": ex["input"], "a": ex["target"]} for ex in examples]
    write(DATA / "bbh" / "tasks.json", json.dumps(tasks, ensure_ascii=False, separators=(",", ":")))
    write(DATA / "licenses" / "bbh-LICENSE.txt", get(f"{raw}/LICENSE"))
    big = get_json("https://api.github.com/repos/google/BIG-bench/commits/HEAD")["sha"]
    write(DATA / "licenses" / "big-bench-LICENSE.txt", get(f"https://raw.githubusercontent.com/google/BIG-bench/{big}/LICENSE"))
    return {"repo": repo, "commit": sha, "items": sum(len(v) for v in tasks.values()), "tasks": len(tasks)}


def fetch_humaneval() -> dict:
    import gzip

    repo = "openai/human-eval"
    sha = head_commit(repo)
    raw = f"https://raw.githubusercontent.com/{repo}/{sha}"
    lines = gzip.decompress(get(f"{raw}/data/HumanEval.jsonl.gz")).decode("utf-8").splitlines()
    items = []
    for line in lines:
        if not line.strip():
            continue
        row = json.loads(line)
        items.append({
            "id": row["task_id"],
            "prompt": row["prompt"],
            "test": row["test"],
            "entry": row["entry_point"],
            "sol": row["canonical_solution"],
        })
    write(DATA / "humaneval" / "problems.json", json.dumps(items, ensure_ascii=False, separators=(",", ":")))
    write(DATA / "licenses" / "humaneval-LICENSE.txt", get(f"{raw}/LICENSE"))
    return {"repo": repo, "commit": sha, "items": len(items)}


def fetch_simpleqa() -> dict:
    import ast
    import csv
    import io

    repo = "openai/simple-evals"
    sha = head_commit(repo)
    body = get("https://openaipublic.blob.core.windows.net/simple-evals/simple_qa_test_set.csv").decode("utf-8")
    items = []
    for i, row in enumerate(csv.DictReader(io.StringIO(body))):
        meta = ast.literal_eval(row["metadata"])
        # Two upstream answers have a source URL glued on (one is only a URL): strip, and drop empties.
        answer = re.sub(r"https?://\S+", "", row["answer"]).strip()
        if not answer:
            continue
        items.append({"id": f"simpleqa-{i}", "q": row["problem"], "a": answer, "topic": meta.get("topic", "")})
    write(DATA / "simpleqa" / "test.json", json.dumps(items, ensure_ascii=False, separators=(",", ":")))
    write(DATA / "licenses" / "simpleqa-LICENSE.txt", get(f"https://raw.githubusercontent.com/{repo}/{sha}/LICENSE"))
    return {"repo": repo, "commit": sha, "items": len(items)}


def ifeval_too_long(row: dict) -> str | None:
    """Why an IFEval prompt is unreasonable for a human in a browser game (None if fine)."""
    for iid, kw in zip(row["instruction_id_list"], row["kwargs"]):
        if iid == "language:response_language":
            return "needs language detection"
        if iid == "length_constraints:number_words" and kw.get("relation") == "at least" and kw["num_words"] > 150:
            return "long"
        if iid == "length_constraints:number_sentences" and kw.get("relation") == "at least" and kw["num_sentences"] > 10:
            return "long"
        if iid in ("length_constraints:number_paragraphs", "length_constraints:nth_paragraph_first_word") and kw["num_paragraphs"] > 4:
            return "long"
        if iid == "detectable_format:multiple_sections" and kw["num_sections"] > 4:
            return "long"
    m = re.search(r"(\d{3,})\s*(\+\s*)?words", row["prompt"])
    if m and int(m.group(1)) > 150:
        return "long"
    return None


def fetch_ifeval() -> dict:
    repo = "google-research/google-research"
    sha = head_commit(repo)
    raw = f"https://raw.githubusercontent.com/{repo}/{sha}"
    lines = get(f"{raw}/instruction_following_eval/data/input_data.jsonl").decode("utf-8").splitlines()
    rows = [json.loads(line) for line in lines if line.strip()]
    kept = []
    for row in rows:
        if ifeval_too_long(row):
            continue
        kept.append({
            "id": f"ifeval-{row['key']}",
            "prompt": row["prompt"],
            "ids": row["instruction_id_list"],
            "kwargs": [{k: v for k, v in kw.items() if v is not None} for kw in row["kwargs"]],
        })
    write(DATA / "ifeval" / "prompts.json", json.dumps(kept, ensure_ascii=False, separators=(",", ":")))
    write(DATA / "licenses" / "ifeval-LICENSE.txt", get(f"{raw}/LICENSE"))
    return {"repo": repo, "commit": sha, "items": len(kept), "of": len(rows)}


FONTS = {
    "BricolageGrotesque.ttf": "ofl/bricolagegrotesque/BricolageGrotesque%5Bopsz%2Cwdth%2Cwght%5D.ttf",
    "IBMPlexMono-Regular.ttf": "ofl/ibmplexmono/IBMPlexMono-Regular.ttf",
    "IBMPlexMono-Bold.ttf": "ofl/ibmplexmono/IBMPlexMono-Bold.ttf",
    "OFL-BricolageGrotesque.txt": "ofl/bricolagegrotesque/OFL.txt",
    "OFL-IBMPlexMono.txt": "ofl/ibmplexmono/OFL.txt",
}


def fetch_fonts() -> dict:
    repo = "google/fonts"
    sha = head_commit(repo)
    for name, path in FONTS.items():
        write(ROOT / "vendor" / "fonts" / name, get(f"https://raw.githubusercontent.com/{repo}/{sha}/{path}"))
    return {"repo": repo, "commit": sha, "files": sorted(FONTS)}


PYODIDE_FILES = {"pyodide.js", "pyodide.mjs", "pyodide.asm.js", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json", "package.json"}


def fetch_pyodide() -> dict:
    import io
    import tarfile

    rel = get_json("https://api.github.com/repos/pyodide/pyodide/releases/latest")
    tag = rel["tag_name"]
    asset = next(a for a in rel["assets"] if a["name"] == f"pyodide-core-{tag}.tar.bz2")
    blob = get(asset["browser_download_url"], max_bytes=30 * 1024**2)
    out = ROOT / "vendor" / "pyodide"
    kept = []
    with tarfile.open(fileobj=io.BytesIO(blob), mode="r:bz2") as tar:
        for m in tar.getmembers():
            base = m.name.rsplit("/", 1)[-1]
            if m.isfile() and base in PYODIDE_FILES:
                write(out / base, tar.extractfile(m).read())
                kept.append(base)
    write(out / "LICENSE", get(f"https://raw.githubusercontent.com/pyodide/pyodide/{tag}/LICENSE"))
    return {"repo": "pyodide/pyodide", "release": tag, "files": sorted(kept)}


def main() -> int:
    before = project_size()
    if before > MAX_PROJECT_BYTES:
        print(f"Project is already {before / 1024**3:.2f} GB, over the cap. Aborting.")
        return 1

    print("Fetching GSM8K test set...")
    gsm = fetch_gsm8k()
    print(f"  {gsm['items']} items @ {gsm['commit'][:10]}")

    print("Fetching ARC-AGI-1 evaluation set...")
    arc = fetch_arc()
    print(f"  {arc['items']} tasks @ {arc['commit'][:10]}")

    print("Fetching ARC-AGI-2 evaluation set...")
    arc2 = fetch_arc("arcprize/ARC-AGI-2", "arc2", "arc-agi-2-LICENSE.txt")
    print(f"  {arc2['items']} tasks @ {arc2['commit'][:10]}")

    print("Fetching BIG-Bench Hard...")
    bbh = fetch_bbh()
    print(f"  {bbh['items']} items in {bbh['tasks']} tasks @ {bbh['commit'][:10]}")

    print("Fetching HumanEval...")
    he = fetch_humaneval()
    print(f"  {he['items']} problems @ {he['commit'][:10]}")

    print("Fetching SimpleQA...")
    sqa = fetch_simpleqa()
    print(f"  {sqa['items']} questions")

    print("Fetching IFEval...")
    ife = fetch_ifeval()
    print(f"  {ife['items']} of {ife['of']} prompts kept @ {ife['commit'][:10]}")

    print("Fetching Pyodide core runtime...")
    py = fetch_pyodide()
    print(f"  {py['release']}: {', '.join(py['files'])}")

    print("Fetching fonts...")
    fonts = fetch_fonts()
    print(f"  {len(fonts['files'])} files @ {fonts['commit'][:10]}")

    write(DATA / "sources.json", json.dumps(
        {"gsm8k": gsm, "arc1": arc, "arc2": arc2, "bbh": bbh, "humaneval": he, "simpleqa": sqa, "ifeval": ife,
         "pyodide": py, "fonts": fonts}, indent=2))

    after = project_size()
    print(f"Project size: {after / 1024**2:.1f} MB (cap {MAX_PROJECT_BYTES / 1024**3:.0f} GB)")
    if after > MAX_PROJECT_BYTES:
        print("Over the size cap! Delete data/ and investigate.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
