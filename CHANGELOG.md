# Changelog

## v1.1.0 (2026-12-09)

**Daily**
- Shared Daily posts carry a Wordle-style grid, including the X, Bluesky, Threads and WhatsApp links: `🥩 Meatbench #9 · 7.5/12 · CHOICE`, then one emoji row per category.
- Opening a shared Daily offers today's Daily straight away. Older Dailies are labelled ("from Daily #7, 2 days ago") and can still be replayed.
- Best streak next to your streak, and a countdown to the next Daily (it resets at midnight UTC).
- Daily shares get their own link preview.

**Duel**
- "Challenge a friend: same questions": a link that replays the exact items you got. Your friend plays them and gets a head-to-head, category by category. Everything travels in the link; answers are not in it, only right or wrong.

**What's your context window?**
- A new side game: tokens flash one at a time and you type them back in order. The window grows until you miss twice.
- Your span goes on a ladder of language-model memory, from Shannon's bigram (1948) to 10M-token models, with a source for every number and estimates marked. Human span is measured in items, not tokens, and the page says so.
- Its own receipt, share card and link preview. Your best is kept on this device only; "Forget my data" clears it.

## v1.0.0 (2026-12-07)

The first release of Meatbench, "When did AI pass you?". Live at https://meatbench.github.io since 2026-12-04.

### The game

- Real items from GSM8K, BIG-Bench Hard, ARC-AGI 1 and 2, HumanEval, SimpleQA and IFEval, graded the way the models were graded.
- Quick, Full and Daily runs, plus Versus: one model, every category it has a published score in.
- A result that places you next to the published model scores: the model you're closest to, the release era you fit best, and confidence intervals, because a handful of questions is not a lot of data.
- A deli receipt and share pages with link previews for every era.
- Everything runs in the browser, including Python for the coding round (Pyodide). No account, no cookies, no tracking.

### Changes since launch (2026-12-04 to 2026-12-07)

**Playing**
- Start a Quick run straight from the top of the page.
- Rounds after the first start by themselves after a short countdown; the first still waits for you.
- A Quit button during a run (it asks before throwing away your answers).
- Multiple choice: a short lock-in after you pick. Pick another to switch, the same one to lock in now, Esc to undo. The pause doesn't count toward your time.
- The model ladder moves as soon as an answer is judged, not when you click Next.
- Versus shows a live scoreboard, scored the same way as the result screen.
- The Daily card shows today's date and your streak.
- Trivia is opt-in: the questions are brutal, and unclear answers are graded by you. Its scoring is unchanged.

**Puzzles and logic**
- Geometric shapes questions explain that the models only saw the SVG path as text, show it one command per line, and draw the shape after you answer.
- ARC grids show their size (rows × columns).
- On phones, ARC examples are a sideways strip, so the paint grid stays close; swatches and tools are 40 px tap targets.

**Results and sharing**
- The receipt is readable from the first frame; the print-in only darkens the ink.
- Save the receipt as an image, use the device's own share sheet where available, or post with plain links to X, Bluesky, Threads, Reddit, WhatsApp and Telegram (no scripts, nothing loads until you click).
- The launch video is linked from the start page and the README.

**Fixes**
- No more stray "null" after a correct ARC answer.
- The streak counter clears its old count after a miss.
- The lock-in hint disappears once an answer is judged.

Old result links keep working.
