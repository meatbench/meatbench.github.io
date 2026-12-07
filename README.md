<p align="center"><img src="logo.svg" width="104" alt=""></p>

<h1 align="center">Meatbench</h1>

<p align="center">
  <b>When did AI pass you?</b><br>
  Evals for biological language models.<br><br>
  <a href="https://meatbench.github.io"><b>Play at meatbench.github.io</b></a><br>
  <a href="https://youtube.com/shorts/6a_UQ5EIcw0">Watch the 50-second launch video</a>
</p>

---

Meatbench gives you real items from public AI benchmarks, grades your answers the way the models were graded, and puts your score next to the published results of the models that took the same test. Then it tells you which month AI passed you.

It runs entirely in your browser. No account, no cookies, no tracking.

<p align="center">
  <img src="img/hero.jpg" width="32%" alt="The start page: When did AI pass you?">
  <img src="img/question.jpg" width="32%" alt="A logic question from BIG-Bench Hard, with the model ladder above it">
  <img src="img/result.jpg" width="32%" alt="A result: the release era you match, and the deli receipt">
</p>

## The benchmarks

| Category | Benchmark | Graded by |
|---|---|---|
| Math | [GSM8K](https://github.com/openai/grade-school-math) | exact final number |
| Logic | [BIG-Bench Hard](https://github.com/suzgunmirac/BIG-Bench-Hard) (27 subtasks) | exact answer |
| Puzzles | [ARC-AGI-1](https://github.com/fchollet/ARC-AGI) | exact output grid |
| Hard puzzles | [ARC-AGI-2](https://github.com/arcprize/ARC-AGI-2) | exact output grid |
| Trivia | [SimpleQA](https://github.com/openai/simple-evals) | you, against the reference answer |
| Coding | [HumanEval](https://github.com/openai/human-eval) | the benchmark's unit tests, run in your browser |
| Writing | [IFEval](https://github.com/google-research/google-research/tree/master/instruction_following_eval) | the benchmark's automatic instruction checks |

Math, Logic and Puzzles are in every run. The rest are opt-in. Modes: **Quick** (~9 min), **Full**, a **Daily** set that's the same for everyone, and **Versus**, where you pick one model and play it in every category it has a score in.

## How the scoring works

- **Your score per category** comes with a 95% [Wilson interval](https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval). A short run gives a wide interval, and the results say so.
- **"AI passed you"** is the first model, in release order, whose published score is above yours. Your interval turns that into a date range.
- **Your era** ("an early‑2026 frontier model") comes from asking every model how likely it was to produce your exact pattern of right and wrong answers. Each era is scored by how well its frontier models fit, and a bar shows how the fit splits across eras. If no era clearly wins, it says "probably".
- **Versus** compares you with the model category by category. Rounds where the model's score falls inside your interval are flagged as too close to call.

Everything playful (the model ladder, combos, sounds, the deli receipt and its meat grade) sits on top and never touches the questions, timing or grading.

**Caveats.** Model scores come from technical reports and leaderboards, often with few-shot prompting or chain of thought, so the comparison is close but not exact. You see a handful of items, models saw the whole test set. Scores marked *est.* are estimates and are shown as such.

## Data

- [`data/scores.json`](data/scores.json) holds the model scores. Every entry has a source URL, and unverified ones are marked.
- Benchmark items are downloaded from their official repositories, pinned to a commit, with their licenses. See [`data/NOTICE.md`](data/NOTICE.md) for licenses and for the datasets deliberately left out.
- `scripts/fetch_datasets.py` re-downloads the items. `scripts/refresh_scores.py` pulls new scores from the ARC Prize leaderboard and Epoch AI.

## Privacy

Nothing you answer leaves your browser. There are no cookies, no analytics and no third-party requests: fonts and the Python runtime ([Pyodide](https://pyodide.org)) are self-hosted. Settings and Daily history stay in your browser's local storage, and the landing page has a "Forget my data" button. Shared result links carry the result in the link itself (after the `#`), so nothing is stored on a server.

## Run it locally

No build step and no dependencies, just static files.

```
py scripts/serve.py
```

Then open http://localhost:8123.

<details>
<summary>Project layout</summary>

```
index.html, css/   the page and styles
js/main.js         app flow: modes, rounds, HUD, model ladder, Daily history
js/results.js      results: eras, receipt, charts, share card and links
js/core/           graders (incl. IFEval checks), seeded RNG, statistics
js/bench/          one UI per benchmark, plus the Python worker for HumanEval
js/fx.js           sound effects and animations
data/              benchmark items, model scores, licenses
r/                 share-link pages: one per era, each with its own preview image
vendor/            self-hosted Pyodide and fonts
scripts/           dataset fetcher, score refresher, dev server
```
</details>

## License

The code is [MIT](LICENSE). Benchmark items, fonts and Pyodide keep their own licenses, listed in [`data/NOTICE.md`](data/NOTICE.md).

---

<p align="center">Made by <a href="https://x.com/Aduneer">@Aduneer</a></p>
