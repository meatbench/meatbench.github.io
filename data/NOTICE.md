# Third-party data

Meatbench redistributes items from these benchmark datasets. Each is used under its own license; the full license texts are in [`licenses/`](licenses/). Exact commits are in [`sources.json`](sources.json).

| Dataset | Source | License | What we ship | Changes |
|---|---|---|---|---|
| GSM8K (test split) | https://github.com/openai/grade-school-math | MIT, © 2021 OpenAI | All 1,319 test problems with answers and worked solutions | Converted from JSONL to JSON; calculator annotations (`<<…>>`) removed from solutions |
| ARC-AGI-1 (evaluation set) | https://github.com/fchollet/ARC-AGI | Apache-2.0 | All 400 evaluation tasks | None (files copied byte for byte) |
| ARC-AGI-2 (evaluation set) | https://github.com/arcprize/ARC-AGI-2 | Apache-2.0 | All 120 public evaluation tasks | None (files copied byte for byte) |
| BIG-Bench Hard | https://github.com/suzgunmirac/BIG-Bench-Hard | MIT (derived from [BIG-bench](https://github.com/google/BIG-bench), Apache-2.0) | All 6,511 items across 27 subtasks | Merged into one JSON file; canary strings dropped |
| HumanEval | https://github.com/openai/human-eval | MIT, © OpenAI | All 164 problems with tests and reference solutions | Converted from gzipped JSONL to JSON |
| SimpleQA | https://github.com/openai/simple-evals | MIT, © OpenAI | 4,325 of the 4,326 questions and answers, with topic | Kept question, answer, topic; dropped source URLs. Removed a URL that was glued onto one answer, and dropped one item whose answer was only a URL |
| IFEval | https://github.com/google-research/google-research/tree/master/instruction_following_eval | Apache-2.0, © Google | 446 of the 541 prompts, with their instruction IDs and arguments | Converted from JSONL to JSON; dropped prompts that need language detection or ask for very long answers (over 150 words, 10 sentences or 4 paragraphs/sections). The instruction checkers are re-implemented in JavaScript (`js/core/ifeval.js`), with simpler sentence splitting and tokenization than the original |

The BIG-Bench Hard subtask *salient translation error detection* contains sentences adapted from German Wikipedia (CC BY-SA), as documented by BIG-bench.

Model scores in [`scores.json`](scores.json) are facts quoted from the cited publications, each with its source URL. ARC-AGI-1/2 scores for 2025–2026 models come from the official [ARC Prize leaderboard](https://arcprize.org/leaderboard) (semi-private set), and recent SimpleQA scores from the [Kaggle SimpleQA leaderboard](https://www.kaggle.com/benchmarks/openai/simpleqa) and from [Epoch AI's SimpleQA Verified runs](https://epoch.ai/benchmarks/simple-qa-verified) (Epoch AI benchmarking data, CC BY 4.0; we use the scores and release dates). SimpleQA Verified is Google's cleaned 1,000-question subset of SimpleQA, so those entries are labelled as such. Entries marked `estimate` are our own guesses for saturated benchmarks (GSM8K, BBH, HumanEval, IFEval) that labs no longer report, and are labelled "est." in the UI.

## Runtime
| Software | Source | License | Changes |
|---|---|---|---|
| Pyodide core (CPython in WebAssembly) | https://github.com/pyodide/pyodide | MPL-2.0 (`vendor/pyodide/LICENSE`) | None; only the core runtime files are kept |
| Bricolage Grotesque (variable) | https://github.com/ateliertriay/bricolage | SIL OFL 1.1 (`vendor/fonts/`) | None |
| IBM Plex Mono (Regular, Bold) | https://github.com/IBM/plex | SIL OFL 1.1 (`vendor/fonts/`) | None |

Sound effects are synthesized in the browser with the Web Audio API; there are no audio files.

## Deliberately not included
- **MMLU**: the repository is MIT, but the questions were collected from third-party practice exams and other sites online, and the MIT license can't cover material its authors didn't write.
- **MATH**: competition problems (AMC/AIME) owned by the MAA.
- **HellaSwag**: its GitHub repository is currently blocked "for legal reasons" (HTTP 451), and it is partly built from WikiHow text (CC BY-NC-SA).
- **GPQA**: its authors ask that it not be posted online in plain text.
