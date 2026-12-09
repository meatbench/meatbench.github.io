import { h, clear, fmtDuration, logoMark, loadLogo, loadMeat, arcWall, ARC_COLORS } from "./ui.js";
import { placement, passedText, passedRangeText, fmtMonth, parseDate } from "./core/stats.js";
import { dailyNumber, hashString, todayUTC, daysBetween, nextDailyIn } from "./core/rng.js";
import { sfx, confetti, shake } from "./fx.js";

export const BENCH_ORDER = ["gsm8k", "bbh", "simpleqa", "humaneval", "ifeval", "arc1", "arc2"];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (x) => `${Math.round(x)}%`;
const emoji = (v) => (v >= 1 ? "🟩" : v <= 0 ? "🟥" : "🟨");
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const MODE_NAMES = { quick: "QUICK", full: "FULL", daily: "DAILY", vs: "VERSUS", duel: "DUEL" };

/* ---------- share link encoding ---------- */

export function encodeRun(run) {
  const json = JSON.stringify(run);
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(json)));
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Checks and clamps a results object {bench: [0..1, ...]} in place. Unknown benches make it invalid. */
function cleanR(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return false;
  for (const k of Object.keys(r)) {
    if (!BENCH_ORDER.includes(k) || !Array.isArray(r[k]) || r[k].length > MAX_ITEMS) return false;
    r[k] = r[k].map((v) => Math.max(0, Math.min(1, Number(v) || 0)));
  }
  return true;
}
const MAX_ITEMS = 20; // per category; the biggest mode has 10

export function decodeRun(str) {
  try {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const run = JSON.parse(new TextDecoder().decode(bytes));
    if (!run || !cleanR(run.r)) return null;
    if (run.vs !== undefined && (typeof run.vs !== "string" || run.vs.length > 80)) delete run.vs;
    if (run.d !== undefined && !(typeof run.d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(run.d) && dailyNumber(run.d) >= 1)) delete run.d;
    // v4: the seed, so a friend can replay the exact same items (Daily runs replay by date)
    if (run.s !== undefined && !(Number.isInteger(run.s) && run.s >= 0 && run.s < 2 ** 32)) delete run.s;
    // v4: a duel's other side (their per-item results on the same questions)
    if (run.f !== undefined && !(run.f && typeof run.f === "object" && cleanR(run.f.r))) delete run.f;
    return run;
  } catch {
    return null;
  }
}

/* ---------- grade (cosmetic) ---------- */

/** Meat grade from how many categories AI hasn't passed yet. Purely for fun. */
export function grade(rows) {
  const held = rows.filter((r) => !r.pl.passed).length;
  const avg = rows.reduce((s, r) => s + r.pl.ci.p, 0) / Math.max(1, rows.length);
  if (held === rows.length) return { name: "A5 WAGYU", sub: "Not yet automated", cls: "a5" };
  if (held >= rows.length / 2) return { name: "PRIME", sub: "Partially deprecated", cls: "prime" };
  if (held > 0) return { name: "CHOICE", sub: "Legacy system, still in prod", cls: "choice" };
  if (avg >= 50) return { name: "SELECT", sub: "Fully automated, respectably", cls: "select" };
  return { name: "GROUND CHUCK", sub: "Please return to the training data", cls: "ground" };
}

/** "AI has passed you in 3 of 4 categories" plus the holdouts. */
export function headline(rows) {
  const passed = rows.filter((r) => r.pl.passed);
  const holdouts = rows.filter((r) => !r.pl.passed).map((r) => r.meta.category);
  if (!passed.length) return { title: "Undefeated. For now.", sub: "No model on our list beats you anywhere. Check back next quarter." };
  if (!holdouts.length) return { title: `AI has passed you in all ${rows.length} categories.`, sub: "Every single one. Have you considered becoming a prompt?" };
  return { title: `AI has passed you in ${passed.length} of ${rows.length} categories.`, sub: `Still holding out: ${holdouts.join(", ")}. Cute.` };
}

/* ---------- "you're about as good as X" ---------- */

const baseName = (m) => m.replace(/\s*\((?:[^)]*)\)\s*$/, "").trim();

/** Closest model to your score on one benchmark. Ties go to the older model (it's funnier). */
export function closestModel(pl) {
  const p = pl.ci.p;
  const entries = pl.entries;
  if (!entries.length) return null;
  const top = entries.reduce((a, b) => (b.score > a.score ? b : a));
  if (p > top.score) return { entry: top, above: true };
  const best = [...entries].sort((a, b) =>
    Math.abs(a.score - p) - Math.abs(b.score - p) || (a.estimate ? 1 : 0) - (b.estimate ? 1 : 0) || a.released.localeCompare(b.released))[0];
  return { entry: best, above: false, bottom: best.score === Math.min(...entries.map((e) => e.score)) && p < best.score };
}

/** Best score any model had on `bench` by `date` (0 if the benchmark had no scores yet). */
function frontierAt(scoresData, bench, date) {
  let best = 0;
  for (const e of scoresData.scores) if (e.benchmark === bench && e.released <= date && e.score > best) best = e.score;
  return best;
}

let currentScores = null; // set by renderResults so the share helpers can use it

/**
 * "Overall you're about as good as X": the model most likely to have produced your exact
 * right/wrong pattern. Each category is a binomial likelihood (a model with accuracy q getting
 * k of your n questions right), so categories count by how many questions you answered.
 * Where a model has no published score, it gets the best score any model had by its release date
 * (an optimistic guess), so a model can't win just by having no data on the hard parts.
 * `ties` are models the run can't rule out (likelihood within ~7x of the best).
 */
export function overallMatch(rows, scoresData = currentScores) {
  if (!scoresData || !rows.length) return null;
  const best = new Map(); // model -> bench -> best entry
  for (const e of scoresData.scores) {
    const name = baseName(e.model);
    if (!best.has(name)) best.set(name, new Map());
    const m = best.get(name);
    if (!m.has(e.benchmark) || e.score > m.get(e.benchmark).score) m.set(e.benchmark, e);
  }
  const cands = [];
  for (const [name, byBench] of best) {
    const own = [...byBench.values()];
    const released = own.map((e) => e.released).sort()[0];
    let ll = 0, cats = 0;
    for (const { bench, values } of rows) {
      const e = byBench.get(bench);
      // No published score: assume the best any model had by this model's release (optimistic).
      const score = e ? e.score : frontierAt(scoresData, bench, released);
      if (e) cats++;
      const n = values.length, k = values.reduce((s, v) => s + v, 0);
      const q = Math.min(0.995, Math.max(0.005, score / 100));
      ll += k * Math.log(q) + (n - k) * Math.log(1 - q);
    }
    // "Frontier" = within 80% of the best score on each of its benchmarks when it came out.
    const frontier = own.every((e) => e.score >= 0.8 * frontierAt(scoresData, e.benchmark, e.released));
    cands.push({ name, ll, cats, released, org: own[0].org, frontier });
  }
  const need = Math.min(rows.length, 2);
  const pool = cands.filter((c) => c.cats >= need);
  if (!pool.length) return null;
  pool.sort((x, y) => y.ll - x.ll || y.cats - x.cats || y.released.localeCompare(x.released));
  const top = pool[0];
  const ties = pool.slice(1).filter((m) => top.ll - m.ll < 2).map((m) => m.name);
  return { name: top.name, org: top.org, released: top.released, ties, tier: tierOf(cands.filter((c) => c.frontier && c.cats >= 1)) };
}

/* ---------- head-to-head ---------- */

/** Each model's best score per benchmark: Map(name -> {name, org, released, scores: {bench: entry}}). */
export function opponents(scoresData) {
  const out = new Map();
  for (const e of scoresData.scores) {
    if (!BENCH_ORDER.includes(e.benchmark)) continue;
    const name = baseName(e.model);
    if (!out.has(name)) out.set(name, { name, org: e.org, released: e.released, scores: {} });
    const m = out.get(name);
    if (!m.scores[e.benchmark] || e.score > m.scores[e.benchmark].score) m.scores[e.benchmark] = e;
    if (e.released < m.released) m.released = e.released;
  }
  return out;
}

/**
 * Category-by-category result against one model. A category is a win or loss on the plain
 * numbers; `close` marks ones where the model's score sits inside your 95% interval, i.e. a
 * rematch could easily flip it.
 */
function versus(rows, opp) {
  const cats = rows.filter((r) => opp.scores[r.bench]).map((r) => {
    const them = opp.scores[r.bench];
    const you = r.pl.ci.p;
    const result = you > them.score ? "win" : you < them.score ? "loss" : "draw";
    const close = them.score >= r.pl.ci.lo && them.score <= r.pl.ci.hi;
    return { ...r, them, you, result, close };
  });
  const w = cats.filter((c) => c.result === "win").length, l = cats.filter((c) => c.result === "loss").length;
  return { opp, cats, w, l, d: cats.length - w - l };
}

/** The head-to-head so far during a Versus run (completed categories in r), scored exactly like the result screen. */
export function liveVersus(scoresData, r, opp) {
  const rows = BENCH_ORDER.filter((b) => r[b]?.length && scoresData.benchmarks[b])
    .map((b) => ({ bench: b, meta: scoresData.benchmarks[b], values: r[b], pl: placement(scoresData, b, r[b]) }));
  return versus(rows, opp);
}

/** The head-to-head for a run, if it was one. */
function versusFor(rows, run) {
  const opp = typeof run.vs === "string" && currentScores ? opponents(currentScores).get(run.vs) : null;
  return opp ? versus(rows, opp) : null;
}

function versusVerdict(v) {
  const noisy = v.cats.filter((c) => c.close).length > v.cats.length / 2;
  return verdictLine(v) + (noisy ? " Most rounds were too close to call, so a rematch could flip it." : "");
}

function verdictLine(v) {
  if (v.w > v.l) return v.l === 0 ? `Flawless. ${v.opp.name} has been returned to the training data.` : `You beat ${v.opp.name}. Screenshot it before the next release.`;
  if (v.w < v.l) return v.w === 0 ? `${v.opp.name} didn't even need to think about it.` : `${v.opp.name} wins. You took some rounds, though.`;
  return "A draw. Neither of you is getting deprecated today.";
}

function versusPanel(v) {
  return h("section", { class: "versus" },
    h("p", { class: "kicker" }, "Head-to-head"),
    h("div", { class: "vs-score" },
      h("div", { class: "vs-side" }, h("span", { class: "vs-name" }, "You"), h("strong", { class: "mono" }, String(v.w))),
      h("span", { class: "vs-dash" }, "–"),
      h("div", { class: "vs-side them" }, h("strong", { class: "mono" }, String(v.l)), h("span", { class: "vs-name" }, v.opp.name))),
    v.d ? h("p", { class: "muted small center" }, `${v.d} ${v.d === 1 ? "draw" : "draws"}`) : null,
    h("p", { class: "vs-verdict" }, versusVerdict(v)),
    h("table", { class: "match-table vs-table" },
      h("tbody", {}, v.cats.map((c) => h("tr", { class: c.result },
        h("th", {}, c.meta.category),
        h("td", { class: "mono" }, pct(c.you)),
        h("td", { class: "vs-mark" }, c.result === "win" ? "beats" : c.result === "loss" ? "loses to" : "ties"),
        h("td", { class: "mono" }, `${c.them.score}%`, c.them.estimate ? h("span", { class: "est" }, " est.") : null),
        h("td", { class: "muted small" }, c.close ? "too close to call" : c.result === "win" ? h("span", { class: "win" }, "clear win") : "clear loss"))))),
  );
}

/* ---------- friend duel: same questions, item by item ---------- */

const sum = (a) => a.reduce((s, v) => s + v, 0);
const fmtK = (k) => (Number.isInteger(k) ? String(k) : k.toFixed(1));
/** "9/12" over every item in a results object (partial credit counts as a fraction). */
export function scoreLine(r) {
  const all = BENCH_ORDER.flatMap((b) => r[b] ?? []);
  return `${fmtK(Math.round(sum(all) * 10) / 10)}/${all.length}`;
}

/** Can this run be replayed by someone else? Daily runs by date, others by seed (v4+). */
export const canReplay = (run) => Boolean(run.d) || Number.isInteger(run.s);

/** Category-by-category result against a friend who answered the same items. */
export function duelOf(r, f) {
  const cats = BENCH_ORDER.filter((b) => r[b]?.length && f[b]?.length).map((b) => {
    const you = sum(r[b]), them = sum(f[b]);
    return { bench: b, you, them, n: r[b].length, mine: r[b], theirs: f[b], result: you > them ? "win" : you < them ? "loss" : "draw" };
  });
  const w = cats.filter((c) => c.result === "win").length, l = cats.filter((c) => c.result === "loss").length;
  const you = sum(cats.map((c) => c.you)), them = sum(cats.map((c) => c.them));
  return { cats, w, l, d: cats.length - w - l, you, them, n: sum(cats.map((c) => c.n)) };
}
const duelFor = (run) => (run.f?.r ? duelOf(run.r, run.f.r) : null);

/** Who won: categories first, total points as the tiebreak. */
const duelWinner = (v) => (v.w !== v.l ? (v.w > v.l ? 1 : -1) : Math.sign(v.you - v.them));

function duelVerdict(v, shared) {
  const who = duelWinner(v);
  if (shared) return who > 0 ? "They won. One of them is a better language model." : who < 0 ? "The challenger held on. One of them is a better language model." : "Dead heat. Two language models, one brain cell between them.";
  if (who > 0) return v.l === 0 && v.d === 0 ? "Clean sweep. One of you is a better language model, and it's you." : "You win. One of you is a better language model, and it's you.";
  if (who < 0) return v.w === 0 && v.d === 0 ? "Swept. One of you is a better language model. Not naming names." : "They win. One of you is a better language model. Not naming names.";
  return "Dead heat. Two language models, one brain cell between you.";
}

function duelPanel(v, scoresData, shared) {
  const [me, them] = shared ? ["Them", "Challenger"] : ["You", "Challenger"];
  return h("section", { class: "versus duel" },
    h("p", { class: "kicker" }, "Duel · same questions"),
    h("div", { class: "vs-score" },
      h("div", { class: "vs-side" }, h("span", { class: "vs-name" }, me), h("strong", { class: "mono" }, String(v.w))),
      h("span", { class: "vs-dash" }, "–"),
      h("div", { class: "vs-side them" }, h("strong", { class: "mono" }, String(v.l)), h("span", { class: "vs-name" }, them))),
    h("p", { class: "muted small center" }, `${fmtK(v.you)}/${v.n} vs ${fmtK(v.them)}/${v.n}${v.d ? ` · ${v.d} ${v.d === 1 ? "draw" : "draws"}` : ""}`),
    h("p", { class: "vs-verdict" }, duelVerdict(v, shared)),
    h("table", { class: "match-table vs-table duel-table" },
      h("tbody", {}, v.cats.map((c) => h("tr", { class: c.result },
        h("th", {}, scoresData.benchmarks[c.bench]?.category ?? c.bench),
        h("td", { class: "duel-grid", "aria-label": `${me}: ${fmtK(c.you)} of ${c.n}` }, c.mine.map(emoji).join("")),
        h("td", { class: "mono" }, `${fmtK(c.you)}–${fmtK(c.them)}`),
        h("td", { class: "duel-grid", "aria-label": `${them}: ${fmtK(c.them)} of ${c.n}` }, c.theirs.map(emoji).join("")))))),
    h("p", { class: "muted small" }, `Same ${v.n} items, item by item. That's a small sample, so this settles bragging rights, not science.`),
  );
}

/** Model eras, oldest first. `until` is the last release date (inclusive) in the tier. */
export const TIERS = [
  { id: "pre", name: "pre-ChatGPT model", short: "pre-GPT", a: "a", until: "2022-11-29", quip: "Autocomplete with ambitions. You'd fit right in." },
  { id: "chat", name: "2023 chatbot", short: "2023", a: "a", until: "2023-12-31", quip: "As a large language model, you have some limitations." },
  { id: "y2024", name: "2024 model", short: "2024", a: "a", until: "2024-09-11", quip: "Solid. Hallucinates with confidence. Very 2024." },
  { id: "reason", name: "early reasoning model", short: "o1 era", a: "an", until: "2025-06-30", quip: "You think before you answer. Sometimes for too long." },
  { id: "f2025", name: "late-2025 frontier model", short: "late '25", a: "a", until: "2025-12-31", quip: "You'd have topped a leaderboard. For a week." },
  { id: "f2026a", name: "early-2026 frontier model", short: "early '26", a: "an", until: "2026-06-30", quip: "Genuinely good. Already deprecated, but good." },
  { id: "f2026b", name: "late-2026 frontier model", short: "late '26", a: "a", until: "9999-12-31", quip: "Current frontier. Somebody check if you're an API." },
];
/** "You're a late-2026 frontier model" / "You're probably an early reasoning model". */
export const tierPhrase = (t) => `${t.conf < 0.5 ? "probably " : ""}${t.a} ${t.name}`;
const tierIndex = (released) => TIERS.findIndex((t) => released <= t.until);

/**
 * Which era fits your run best. Each tier counts its models' average likelihood (so tiers with
 * many releases don't win by headcount), normalized into a share of confidence. If no tier is
 * clearly ahead, `span` gives the range of tiers that together hold most of it.
 */
function tierOf(pool) {
  const maxLl = Math.max(...pool.map((m) => m.ll));
  const sums = TIERS.map(() => ({ w: 0, n: 0 }));
  // Eras are judged by their frontier models only: a 2026 mini model isn't "a 2026 frontier model".
  for (const m of pool) { const t = sums[tierIndex(m.released)]; t.w += Math.exp(m.ll - maxLl); t.n++; }
  const mass = sums.map((t) => (t.n ? t.w / t.n : 0));
  const total = mass.reduce((a, b) => a + b, 0) || 1;
  const share = mass.map((m) => m / total);
  const best = share.indexOf(Math.max(...share));
  // Grow a contiguous range around the best tier until it holds 80%.
  let lo = best, hi = best, held = share[best];
  while (held < 0.8 && (lo > 0 || hi < TIERS.length - 1)) {
    const left = lo > 0 ? share[lo - 1] : -1, right = hi < TIERS.length - 1 ? share[hi + 1] : -1;
    if (right >= left) held += share[++hi]; else held += share[--lo];
  }
  return { ...TIERS[best], index: best, conf: share[best], lo, hi, share };
}


/** "Can't rule out A, B, C and 13 more." where "13 more" expands in place. */
function tiesLine(ties) {
  const or = (names) => names.join(", ").replace(/, ([^,]*)$/, " or $1");
  if (ties.length <= 3) return h("span", { class: "ties" }, `Can't rule out ${or(ties)}.`);
  const rest = h("span", {}, `${ties.slice(0, 3).join(", ")} and `,
    h("button", { class: "linklike", type: "button", "aria-label": `Show all ${ties.length} models`,
      onclick: () => rest.replaceChildren(or(ties)) }, `${ties.length - 3} more`));
  return h("span", { class: "ties" }, "Can't rule out ", rest, ".");
}

/** One row of segments, one per tier, shaded by how well each era fits your run. */
function tierBar(t) {
  return h("div", { class: "tier-bar", role: "img", "aria-label": `Fit by era: ${TIERS.map((x, i) => `${x.name} ${Math.round(t.share[i] * 100)}%`).join(", ")}` },
    TIERS.map((x, i) => h("div", { class: `tier-seg${i === t.index ? " best" : ""}`, style: `--w:${Math.max(0.04, t.share[i] / Math.max(...t.share))}` },
      h("span", { class: "tier-fill" }),
      h("span", { class: "tier-label" }, x.short),
      h("span", { class: "tier-pct mono" }, `${Math.round(t.share[i] * 100)}%`))));
}

/**
 * The era, as in the launch video: HUMAN-1's black box on a wall of ARC pixels that slowly flickers,
 * and the era's quip as a robot-voice caption.
 */
function eraWall(t, kicker, subject = "You're") {
  const canvas = h("canvas", { class: "era-wall-bg", "aria-hidden": "true" });
  const CELL = 22, seed = 1 + TIERS.indexOf(TIERS.find((x) => x.id === t.id));
  const paint = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1), w = canvas.clientWidth, ht = canvas.clientHeight;
    if (!w || !ht) return;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(ht * dpr);
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    arcWall(g, w, ht, CELL, seed);
  };
  const ro = new ResizeObserver(paint);
  ro.observe(canvas);
  if (!reducedMotion()) {
    // a few cells change color at a time, like the video's wall
    const timer = setInterval(() => {
      if (!canvas.isConnected) { clearInterval(timer); ro.disconnect(); return; }
      const g = canvas.getContext("2d"), cols = Math.ceil(canvas.clientWidth / CELL), rows = Math.ceil(canvas.clientHeight / CELL);
      for (let k = 0; k < 3; k++) {
        g.fillStyle = ARC_COLORS[Math.floor(Math.random() * ARC_COLORS.length)];
        g.fillRect(Math.floor(Math.random() * cols) * CELL + 1, Math.floor(Math.random() * rows) * CELL + 1, CELL - 2, CELL - 2);
      }
    }, 420);
  }
  return h("div", { class: "era-wall" }, canvas,
    h("div", { class: "era-box" },
      h("h2", { class: "era-h" },
        h("span", { class: "era-pre" }, kicker, h("br"), `${subject} ${t.conf < 0.5 ? "probably " : ""}${t.a}`),
        " ", h("span", { class: "era-name" }, t.name.replace(/-/g, "‑")), h("span", { class: "sr-only" }, "."))),
    h("p", { class: "robot-cap" }, h("span", { class: "robot-tag" }, "[ROBOT VOICE]"), " ", h("span", { class: "robot-line" }, t.quip)));
}

const matchLabel = (m) => !m ? "—" : m.above ? `beats every model` : m.entry.model;

/* ---------- timeline chart ---------- */

function timelineSvg(pl, meta) {
  // Narrow screens get a narrower viewBox, so text renders larger relative to the chart.
  const narrow = window.innerWidth < 600;
  const W = narrow ? 420 : 640, H = narrow ? 320 : 290, M = { l: 34, r: 14, t: 18, b: 34 };
  const DAY = 86400000;
  const dates = pl.entries.map((e) => parseDate(e.released).getTime());
  const x0 = Math.min(...dates) - 150 * DAY;
  const x1 = Math.max(...dates) + 200 * DAY;
  const x = (t) => M.l + ((t - x0) / (x1 - x0)) * (W - M.l - M.r);
  const y = (s) => M.t + ((100 - s) / 100) * (H - M.t - M.b);
  const parts = [];

  for (const s of [0, 25, 50, 75, 100]) {
    parts.push(`<line x1="${M.l}" x2="${W - M.r}" y1="${y(s)}" y2="${y(s)}" class="tl-grid"/>`);
    parts.push(`<text x="${M.l - 6}" y="${y(s) + 4}" class="tl-axis" text-anchor="end">${s}</text>`);
  }
  const yStart = new Date(x0).getUTCFullYear() + 1, yEnd = new Date(x1).getUTCFullYear();
  const yearStep = narrow && yEnd - yStart > 3 ? 2 : 1;
  for (let yr = yStart; yr <= yEnd; yr += yearStep) {
    const tx = x(Date.UTC(yr, 0, 1));
    parts.push(`<line x1="${tx}" x2="${tx}" y1="${M.t}" y2="${H - M.b}" class="tl-grid"/>`);
    parts.push(`<text x="${tx}" y="${H - M.b + 18}" class="tl-axis" text-anchor="middle">${yr}</text>`);
  }

  const { lo, hi, p } = pl.ci;
  parts.push(`<rect x="${M.l}" width="${W - M.l - M.r}" y="${y(hi)}" height="${Math.max(2, y(lo) - y(hi))}" class="tl-band"><title>Your 95% range: ${pct(lo)}–${pct(hi)}</title></rect>`);
  parts.push(`<line x1="${M.l}" x2="${W - M.r}" y1="${y(p)}" y2="${y(p)}" class="tl-you"/>`);
  parts.push(`<text x="${M.l + 6}" y="${y(p) - 6}" class="tl-you-label">You · ${pct(p)}</text>`);

  for (const b of meta.humanBaselines ?? []) {
    parts.push(`<line x1="${M.l}" x2="${W - M.r}" y1="${y(b.score)}" y2="${y(b.score)}" class="tl-baseline"/>`);
    parts.push(`<text x="${W - M.r - 4}" y="${y(b.score) - 5}" class="tl-axis" text-anchor="end">${esc(b.label)} ${b.score}%${b.verified ? "" : " (unverified)"}</text>`);
  }

  const f = pl.front;
  if (f.length) {
    let d = `M ${x(parseDate(f[0].released).getTime())} ${y(f[0].score)}`;
    for (let i = 1; i < f.length; i++) d += ` H ${x(parseDate(f[i].released).getTime())} V ${y(f[i].score)}`;
    d += ` H ${W - M.r}`;
    parts.push(`<path d="${d}" class="tl-frontier"/>`);
  }

  if (pl.passed && !pl.beforeAll) {
    const tx = x(parseDate(pl.passed.released).getTime());
    parts.push(`<line x1="${tx}" x2="${tx}" y1="${M.t}" y2="${H - M.b}" class="tl-passed"/>`);
  }

  // Labels are placed greedily (frontier first) and dropped if every spot collides.
  const placed = [];
  const overlaps = (b) => placed.some((q) => b.x1 > q.x0 && b.x0 < q.x1 && b.y1 > q.y0 && b.y0 < q.y1);
  const labelFor = (e, cx, cy) => {
    const w = e.model.length * 5.6, hgt = 12;
    for (const [dx, dy, anchor] of [[7, -7, "start"], [7, 15, "start"], [-7, -7, "end"], [-7, 15, "end"], [0, -12, "middle"], [0, 22, "middle"]]) {
      const tx = cx + dx;
      const bx0 = anchor === "start" ? tx : anchor === "end" ? tx - w : tx - w / 2;
      const box = { x0: bx0, x1: bx0 + w, y0: cy + dy - hgt + 2, y1: cy + dy + 2 };
      if (box.x0 < M.l || box.x1 > W - 2 || box.y0 < 2 || box.y1 > H - M.b) continue;
      if (overlaps(box)) continue;
      placed.push(box);
      return `<text x="${tx}" y="${cy + dy}" text-anchor="${anchor}" class="tl-label">${esc(e.model)}</text>`;
    }
    return "";
  };
  const dotXY = (e) => [x(parseDate(e.released).getTime()), y(e.score)];
  pl.entries.forEach((e) => { const [cx, cy] = dotXY(e); placed.push({ x0: cx - 5, x1: cx + 5, y0: cy - 5, y1: cy + 5 }); });
  const labels = new Map();
  for (const e of [...f, ...pl.entries.filter((e) => !f.includes(e))]) labels.set(e, labelFor(e, ...dotXY(e)));
  for (const e of pl.entries) {
    const [cx, cy] = dotXY(e);
    parts.push(
      `<g><title>${esc(e.model)} · ${e.score}% · ${esc(e.setting)} · ${fmtMonth(e.released)}${e.estimate ? " · our estimate" : e.verified ? "" : " · unverified"}</title>` +
      `<circle cx="${cx}" cy="${cy}" r="${f.includes(e) ? 5.5 : 4.5}" class="${e.estimate ? "tl-dot est" : e.verified ? "tl-dot" : "tl-dot hollow"}"/>` +
      `${labels.get(e)}</g>`,
    );
  }

  return `<svg viewBox="0 0 ${W} ${H}" class="timeline" role="img" aria-label="${esc(meta.name)} scores over time, with your score band">${parts.join("")}</svg>`;
}

/* ---------- receipt ---------- */

// Compact form for the narrow receipt: "by Oct 2021 at the latest" -> "≤ OCT 2021".
const shortPassed = (pl) => passedText(pl).replace(/^by (.+) at the latest$/i, "≤ $1").toUpperCase();

function orderNo(run) {
  return String(hashString(JSON.stringify(run.r)) % 10000).padStart(4, "0");
}

function receipt(rows, run, g) {
  const line = (left, right, cls = "") => h("div", { class: `r-line ${cls}` }, h("span", {}, left), h("span", { class: "r-dots", "aria-hidden": "true" }), h("span", {}, right));
  const held = rows.filter((r) => !r.pl.passed).length;
  const lines = [
    h("div", { class: "r-head" }, h("div", { class: "r-logo" }, logoMark(), "MEATBENCH DELI"), h("div", {}, "Fresh benchmarks, daily")),
    h("div", { class: "r-meta" },
      h("span", {}, `ORDER #${orderNo(run)}`),
      h("span", {}, `HUMAN-1 · ${run.d ? `DAILY #${dailyNumber(run.d)}` : MODE_NAMES[run.m] ?? "RUN"}`)),
    h("hr", { class: "r-sep" }),
    ...rows.flatMap(({ meta, pl }) => [
      line(`${meta.category.toUpperCase()} (${meta.name})`, `${pct(pl.ci.p)}`, "r-item"),
      line(`  ≈ ${matchLabel(closestModel(pl))}`, pl.passed ? `PASSED ${shortPassed(pl)}` : "NOT PASSED ★", pl.passed ? "r-sub" : "r-sub win"),
    ]),
    h("hr", { class: "r-sep" }),
    ...(() => { const v = versusFor(rows, run); return v ? [line(`VS ${v.opp.name.toUpperCase()}`, `${v.w}–${v.l}${v.d ? `–${v.d}` : ""}`, v.w > v.l ? "r-total win" : "r-total")] : []; })(),
    ...(() => { const v = duelFor(run); return v ? [line("DUEL VS CHALLENGER", `${v.w}–${v.l}${v.d ? `–${v.d}` : ""}`, duelWinner(v) > 0 ? "r-total win" : "r-total")] : []; })(),
    line("ITEMS CORRECT", scoreLine(run.r)),
    line("CATEGORIES HELD", `${held}/${rows.length}`, "r-total"),
    run.c > 1 ? line("BEST STREAK", `x${run.c}`) : null,
    run.t ? line("TIME AT COUNTER", fmtDuration(run.t)) : null,
  ].filter(Boolean);
  const stamp = h("div", { class: `stamp ${g.cls}`, "aria-label": `Grade: ${g.name}` },
    h("span", { class: "stamp-top" }, "MEATBENCH GRADE"),
    h("strong", {}, g.name),
    h("span", { class: "stamp-sub" }, g.sub));
  const foot = h("div", { class: "r-foot" }, "THANK YOU FOR BEING HUMAN", h("div", { class: "r-barcode", "aria-hidden": "true" }));
  return { el: h("div", { class: "receipt-wrap" }, h("div", { class: "receipt" }, lines, stamp, foot)), lines: [...lines], foot, stamp };
}

/**
 * The receipt is in the page, fully visible, from the start. Printing it is a CSS animation over it
 * (each line fades in after --i x 85 ms, then the stamp slams), so a slow or background tab never
 * shows a blank receipt. The sounds follow the same clock.
 */
async function printReceipt({ el, lines, foot }, g, animate) {
  if (!animate || reducedMotion()) return;
  const paper = el.querySelector(".receipt"), all = [...lines, foot];
  all.forEach((l, i) => l.style.setProperty("--i", i));
  paper.style.setProperty("--stamp-at", `${all.length * 85 + 350}ms`);
  paper.classList.add("printing");
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < all.length; i++) {
    await wait(85);
    if (!el.isConnected) return;
    sfx.print();
  }
  await wait(350);
  if (!el.isConnected) return;
  const stamp = paper.querySelector(".stamp");
  sfx.stamp();
  setTimeout(() => {
    shake(el);
    if (g.cls === "a5" || g.cls === "prime") { confetti(stamp, { count: 60, spread: 1.6 }); if (g.cls === "a5") sfx.fanfare(); }
  }, 180);
}

/* ---------- share card (canvas, receipt style) ---------- */

const STAMP_INK = { a5: "#8a6206", prime: "#c3241b", choice: "#2e7d4f", select: "#285aa0", ground: "#6e503c" };

export async function drawCard(rows, run) {
  try { await Promise.all([document.fonts.load('700 30px "Plex Mono"'), document.fonts.load('400 30px "Plex Mono"'), document.fonts.load('800 60px "Bricolage"')]); } catch { /* fall back */ }
  const g = grade(rows);
  const W = 1080, H = 540 + rows.length * 104 + 400;
  const om = overallMatch(rows);
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  const mono = (w, s) => `${w} ${s}px "Plex Mono", ui-monospace, Consolas, monospace`;
  const disp = (w, s) => `${w} ${s}px "Bricolage", ui-sans-serif, system-ui, sans-serif`;

  // background: the receipt lying on the hero's (illustrated) slab of meat
  const meat = await loadMeat();
  x.fillStyle = "#7a1e19"; x.fillRect(0, 0, W, H);
  if (meat) {
    const s = Math.max(W / meat.width, H / meat.height);
    x.drawImage(meat, (W - meat.width * s) / 2, (H - meat.height * s) / 2, meat.width * s, meat.height * s);
  }
  x.fillStyle = "rgba(12,4,3,0.18)"; x.fillRect(0, 0, W, H);
  x.save(); x.translate(W / 2, H / 2); x.rotate(-0.018); x.translate(-W / 2, -H / 2);

  const px = 110, pw = W - 220, top = 60, bottom = H - 60;
  x.fillStyle = "#fbf6ec";
  x.beginPath();
  x.moveTo(px, top);
  x.lineTo(px + pw, top);
  x.lineTo(px + pw, bottom);
  for (let i = px + pw; i > px; i -= 24) { x.lineTo(i - 12, bottom - 12); x.lineTo(i - 24, bottom); }
  x.closePath();
  x.shadowColor = "rgba(0,0,0,0.45)"; x.shadowBlur = 40; x.shadowOffsetY = 16;
  x.fill();
  x.shadowColor = "transparent";

  const ink = "#2a1d17", muted = "#7a6656";
  const L = px + 50, R = px + pw - 50;
  let y = top + 90;
  x.fillStyle = ink; x.textAlign = "center";
  x.font = disp(800, 52);
  const logo = await loadLogo();
  if (logo) {
    const s = 66, gap = 14, label = "MEATBENCH DELI", x0 = W / 2 - (s + gap + x.measureText(label).width) / 2;
    x.drawImage(logo, x0, y - 52, s, s);
    x.textAlign = "left"; x.fillText(label, x0 + s + gap, y); x.textAlign = "center";
  } else x.fillText("🥩 MEATBENCH DELI", W / 2, y);
  y += 44; x.font = mono(400, 24); x.fillStyle = muted;
  x.fillText(`HUMAN-1 · ${run.d ? `DAILY #${dailyNumber(run.d)}` : MODE_NAMES[run.m] ?? "RUN"} · ORDER #${orderNo(run)}`, W / 2, y);
  y += 70;
  const vs = versusFor(rows, run);
  const duel = duelFor(run);
  const head = vs ? `Me ${vs.w}–${vs.l} ${vs.opp.name}` : duel ? `Me ${duel.w}–${duel.l} my challenger` : om ? `I'm ${tierPhrase(om.tier)}` : "I'm a human. Allegedly.";
  x.fillStyle = ink; x.font = disp(800, head.length > 30 ? 38 : 46);
  x.fillText(head, W / 2, y);
  if (om) { y += 42; x.font = mono(400, 24); x.fillStyle = muted; x.fillText((vs || duel ? `and I'm ${tierPhrase(om.tier)}` : `closest single model: ${om.name}`).toUpperCase(), W / 2, y); }
  y += 44;
  const dash = () => { x.strokeStyle = muted; x.setLineDash([10, 8]); x.beginPath(); x.moveTo(L, y); x.lineTo(R, y); x.stroke(); x.setLineDash([]); };
  dash(); y += 56;

  const row = (left, right, font, color = ink, rightColor = color) => {
    x.font = font; x.textAlign = "left"; x.fillStyle = color; x.fillText(left, L, y);
    x.textAlign = "right"; x.fillStyle = rightColor; x.fillText(right, R, y);
    const lw = x.measureText(right).width;
    x.textAlign = "left";
    const used = x.measureText(left).width;
    x.fillStyle = muted;
    for (let d = L + used + 14; d < R - lw - 14; d += 14) x.fillRect(d, y - 6, 3, 3);
  };
  for (const { meta, pl, values } of rows) {
    row(`${meta.category.toUpperCase()}  ${values.map(emoji).join("")}`, pct(pl.ci.p), mono(700, 30));
    y += 40;
    const m = closestModel(pl);
    let left = `  ≈ ${matchLabel(m)}`;
    x.font = mono(400, 24);
    while (x.measureText(left).width > 470 && left.length > 6) left = left.slice(0, -2) + "…";
    row(left, pl.passed ? `PASSED ${shortPassed(pl)}` : "NOT PASSED ★", mono(400, 24), muted, pl.passed ? ink : "#2e7d4f");
    y += 64;
  }
  y -= 20; dash(); y += 50;
  row("CATEGORIES HELD", `${rows.filter((r) => !r.pl.passed).length}/${rows.length}`, mono(700, 30));

  // stamp: an ink outline, like the launch video's PRIME
  x.save();
  x.translate(W / 2 + 30, y + 160);
  x.rotate(-0.14);
  x.globalCompositeOperation = "multiply"; x.globalAlpha = 0.92;
  const ink2 = STAMP_INK[g.cls] ?? STAMP_INK.prime;
  x.strokeStyle = ink2; x.lineWidth = 10;
  x.strokeRect(-200, -94, 400, 188);
  x.fillStyle = ink2;
  x.textAlign = "center";
  x.font = mono(700, 18); x.fillText("MEATBENCH GRADE", 0, -54);
  let size = 112;
  do { x.font = disp(800, size); x.fontStretch = "condensed"; size -= 4; } while (x.measureText(g.name).width > 350 && size > 40);
  x.fillText(g.name, 0, 36);
  x.fontStretch = "normal";
  x.font = mono(700, 15); x.fillText(g.sub.toUpperCase().slice(0, 34), 0, 72);
  x.restore();
  x.restore(); // the receipt's tilt

  x.fillStyle = "rgba(11,7,6,0.86)"; x.fillRect(0, H - 46, W, 46);
  x.textAlign = "center"; x.fillStyle = "#f6ecdc"; x.font = mono(400, 21);
  x.fillText("Real benchmark items vs published model scores · meatbench.github.io", W / 2, H - 16);
  return c;
}

/* ---------- text share ---------- */

/**
 * A result link. It goes through the era's preview page (r/<id>/, pre-generated), so link cards on
 * X, Discord etc. show the sharer's era; that page forwards to the app with the run after the #.
 */
function shareUrl(run, vs, om) {
  const page = vs ? "r/vs/" : run.d && !run.f ? "r/daily/" : om?.tier ? `r/${om.tier.id}/` : "";
  return `${new URL(page, new URL(".", location.href)).href}#r=${encodeRun(run)}`;
}

/** A "same questions, your turn" link: the run without its own duel, through the duel preview page. */
export function challengeUrl(run) {
  const { f, vs, ...rest } = run;
  return `${new URL("r/duel/", new URL(".", location.href)).href}#c=${encodeRun(rest)}`;
}

export function challengeText(run, url) {
  return `🥩 I scored ${scoreLine(run.r)} on Meatbench${run.d ? ` Daily #${dailyNumber(run.d)}` : ""}. Same questions, your turn: ${url}`;
}

/**
 * Length as X counts it: a link is 23, most Latin/punctuation is 1, everything else
 * (emoji, ≈, CJK) is 2. Close enough to keep posts under the 280 limit.
 */
export function xLength(text) {
  let n = 0;
  for (const part of text.split(/(https?:\/\/\S+)/)) {
    if (/^https?:\/\//.test(part)) { n += 23; continue; }
    for (const ch of part) {
      const c = ch.codePointAt(0);
      if (c >= 0xfe00 && c <= 0xfe0f) continue; // variation selectors
      n += c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247) ? 1 : 2;
    }
  }
  return n;
}

// "AI passed me: ~early 2026", from the era that fits you best.
const PASSED_ME = { pre: "before ChatGPT", chat: "~2023", y2024: "~2024", reason: "~the o1 era", f2025: "~late 2025", f2026a: "~early 2026", f2026b: "~just now" };

/** The Wordle-style block shown on the results screen: the post header plus one emoji row per category, never trimmed. */
const NEWLINE = String.fromCharCode(10);
export function fullGrid(rows, run) {
  return shareText(rows, run, "", false).split(NEWLINE).filter((l) => l && !l.startsWith("AI passed me") && !l.startsWith("Overall"))
    .map((l) => l.replace(/  ≈ .*$/, "")).join(NEWLINE);
}

export function shareText(rows, run, url, short = false) {
  const g = grade(rows);
  const vs = versusFor(rows, run);
  const duel = duelFor(run);
  const score = scoreLine(run.r);
  const name = `Meatbench${run.d ? ` #${dailyNumber(run.d)}` : ""}${duel ? " duel" : ""}`;
  const head = vs ? `🥩 ${name} · Me ${vs.w}–${vs.l} ${vs.opp.name} · ${score}`
    : duel ? `🥩 ${name} · Me ${duel.w}–${duel.l} my challenger · ${score}`
    : `🥩 ${name} · ${score} · ${g.name}`;
  const pad = Math.max(...rows.map((r) => r.meta.category.length));
  const grid = rows.map(({ meta, values }) => `${meta.category.padEnd(pad)} ${values.map(emoji).join("")}`);
  const long = rows.map(({ pl }, i) => `${grid[i]}  ≈ ${matchLabel(closestModel(pl))}`);
  const om = overallMatch(rows);
  const overall = om ? `Overall I'm ${tierPhrase(om.tier)} (closest: ${om.name}).` : null;
  const passedMe = `AI passed me: ${rows.some((r) => r.pl.passed) ? (om ? PASSED_ME[om.tier.id] : null) ?? "yes" : "not yet"}`;
  const NL = "\n";
  if (!short) return [head, ...long, run.d ? passedMe : null, overall, url].filter(Boolean).join(NL);
  // short: for posting. The Daily keeps its grid (that's the point); trim until it fits a post.
  const tries = run.d ? [[head, ...grid, passedMe, url], [head, ...grid, url], [head, passedMe, url]] : [[head, ...grid, url], [head, overall, url], [head, url]];
  for (const t of tries) { const text = t.filter(Boolean).join(NL); if (xLength(text) <= 280) return text; }
  return [head, url].join(NL);
}

/* ---------- jokes ---------- */

function quip(pl) {
  if (!pl.passed) return "Still ahead of every model we list. The next release is probably training right now.";
  if (pl.beforeAll) return "The oldest model we list already beats you. It's been deprecated. You haven't. Yet.";
  const near = pl.inBand.map((e) => e.model);
  if (near.length) return `Statistically indistinguishable from ${near.slice(0, 3).join(", ")}. Weights not available.`;
  return `${pl.passed.model} passed you in ${fmtMonth(pl.passed.released)}. Nobody told you.`;
}

/* ---------- main render ---------- */

function sharedBanner(run) {
  if (!run.d) return run.f ? "Someone shared a Meatbench duel with you." : "Someone shared their Meatbench receipt with you.";
  const ago = daysBetween(run.d, todayUTC()), n = dailyNumber(run.d);
  if (ago <= 0) return `Someone shared their receipt for today's Daily #${n}. Same questions are waiting for you.`;
  return `Someone shared their receipt from Daily #${n}, ${ago === 1 ? "yesterday" : `${ago} days ago`}.`;
}

/** "next Daily in 05:12 (resets at midnight UTC)", ticking while it's on screen. */
export function dailyClock() {
  const t = h("span", { class: "mono" });
  const el = h("span", { class: "daily-clock" }, "next Daily in ", t, " (resets at midnight UTC)");
  const tick = () => { t.textContent = nextDailyIn(); };
  tick();
  const timer = setInterval(() => {
    if (el.isConnected) { el.dataset.on = "1"; tick(); }
    else if (el.dataset.on) clearInterval(timer); // shown, then gone: stop
  }, 15000);
  return el;
}

export function renderResults(root, scoresData, run, { shared = false, onRestart, onFight, streak = 0, best = 0, animate = false, cta = [] } = {}) {
  currentScores = scoresData;
  const rows = BENCH_ORDER.filter((b) => run.r[b]?.length && scoresData.benchmarks[b]).map((b) => ({
    bench: b,
    meta: scoresData.benchmarks[b],
    values: run.r[b],
    pl: placement(scoresData, b, run.r[b]),
  }));

  const vs = versusFor(rows, run);
  const duel = duelFor(run);
  const om = overallMatch(rows);
  const url = shareUrl(run, vs, om);
  const toast = h("p", { class: "toast", "aria-live": "polite" });
  const say = (msg) => { toast.textContent = msg; setTimeout(() => (toast.textContent = ""), 2500); };

  const copyText = async () => {
    try { await navigator.clipboard.writeText(shareText(rows, run, url)); say("Copied!"); sfx.click(); }
    catch { say("Couldn't copy. Select the link manually."); }
  };
  const copyGrid = async () => {
    try { await navigator.clipboard.writeText(shareText(rows, run, url, true)); say("Grid copied. Paste it anywhere."); sfx.click(); }
    catch { say("Couldn't copy. Select the grid manually."); }
  };
  // the receipt as a PNG, drawn once and reused (sharing needs it ready the moment you tap)
  let cardBlob = null;
  const card = () => (cardBlob ??= drawCard(rows, run).then((c) => new Promise((res) => c.toBlob(res, "image/png"))));
  const download = (blob) => h("a", { href: URL.createObjectURL(blob), download: "meatbench.png" }).click();
  const copyImage = async () => {
    const blob = await card();
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      say("Receipt copied as image!");
    } catch {
      download(blob);
      say("Receipt downloaded.");
    }
    sfx.print();
  };
  // Friend duel: a link to the same items. The share sheet where there is one, else the clipboard.
  const challenge = async () => {
    const link = challengeUrl(run), text = challengeText(run, link);
    sfx.click();
    if (canShare) {
      try { await navigator.share({ text: text.replace(link, "").trim(), url: link }); return; }
      catch (err) { if (err?.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(text); say("Challenge link copied. Send it to someone you'd like to outscore."); }
    catch { clear(challengeBox).append(h("input", { class: "challenge-link", readonly: true, value: link, "aria-label": "Challenge link", onfocus: (e) => e.target.select() })); }
  };
  const challengeBox = h("div", { class: "challenge-box" });
  const saveImage = async () => { download(await card()); say("Receipt saved."); sfx.print(); };
  // The device's own share sheet: the receipt image plus the text, or text and link where files can't be shared.
  const canShare = typeof navigator.share === "function";
  if (canShare) card();
  const nativeShare = async () => {
    const text = shareText(rows, run, url, true);
    try {
      const file = new File([await card()], "meatbench.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text });
      else await navigator.share({ text: text.replace(url, "").trim(), url });
    } catch (err) { if (err?.name !== "AbortError") say("Couldn't open sharing. Try Copy text + link."); }
  };
  // Plain links to each site's own "new post" page: no scripts, nothing loads until you click one.
  const postText = shareText(rows, run, url, true), postTitle = postText.replace(url, "").trim().replace(/\n/g, " "), enc = encodeURIComponent;
  const POST_TO = [
    ["X", `https://x.com/intent/post?text=${enc(postText)}`],
    ["Bluesky", `https://bsky.app/intent/compose?text=${enc(postText)}`],
    ["Threads", `https://www.threads.net/intent/post?text=${enc(postText)}`],
    ["Reddit", `https://www.reddit.com/submit?url=${enc(url)}&title=${enc(postTitle)}`],
    ["WhatsApp", `https://wa.me/?text=${enc(postText)}`],
    ["Telegram", `https://t.me/share/url?url=${enc(url)}&text=${enc(postTitle)}`],
  ];

  const g = grade(rows);
  const hl = headline(rows);
  const rc = receipt(rows, run, g);
  document.title = vs ? `Me ${vs.w}–${vs.l} ${vs.opp.name} · Meatbench` : duel ? `Duel ${duel.w}–${duel.l} · Meatbench` : om ? `I'm ${tierPhrase(om.tier)} · Meatbench` : "Meatbench";

  // The natural next fight: a rematch, or the model you just matched.
  function fightCta() {
    const name = vs ? vs.opp.name : om?.name;
    const opp = name && opponents(scoresData).get(name);
    if (!onFight || !opp || Object.keys(opp.scores).length < 2) return null;
    const label = vs ? (shared ? `Fight ${name} yourself →` : `Rematch ${name} →`) : `Think you can take ${name}? Fight it →`;
    return h("p", { class: "fight-cta" }, h("button", { class: "linklike", type: "button", onclick: () => onFight(name) }, label));
  }

  clear(root).append(
    h("section", { class: "results" },
      shared ? h("p", { class: "banner" }, sharedBanner(run)) : null,
      cta.length ? h("div", { class: "next-cta" }, cta.map((c, i) =>
        h("button", { class: `btn ${i ? "" : "primary big"}`, type: "button", onclick: c.onclick }, c.label))) : null,
      h("div", { class: "results-top" },
        h("div", { class: "results-intro" },
          vs ? versusPanel(vs) : null,
          duel ? duelPanel(duel, scoresData, shared) : null,
          om
            ? eraWall(om.tier, run.d ? `HUMAN-1 · Daily #${dailyNumber(run.d)} · model card` : "HUMAN-1 · model card")
            : [h("p", { class: "kicker" }, run.d ? `Daily #${dailyNumber(run.d)} · your model card` : "Your model card"), h("h2", { class: "headline-title" }, hl.title)],
          om ? tierBar(om.tier) : null,
          h("figure", { class: "share-grid" },
            h("pre", { "aria-label": "Your result grid" }, fullGrid(rows, run)),
            h("button", { class: "btn primary", type: "button", onclick: copyGrid }, "🟩 Copy grid")),
          om ? h("p", { class: "muted small" }, "Closest single model: ", h("strong", {}, om.name), ` (${om.org}, ${fmtMonth(om.released)}). `,
            om.ties.length ? tiesLine(om.ties) : null,
            run.m === "full" ? " Play again to narrow it down." : " Full mode narrows it down.") : null,
          h("table", { class: "match-table" },
            h("tbody", {}, rows.map(({ meta, pl }) => {
              const m = closestModel(pl);
              return h("tr", {},
                h("th", {}, meta.category),
                h("td", { class: "mono" }, pct(pl.ci.p)),
                h("td", {}, m?.above ? h("span", { class: "win" }, "beats every model") : [h("span", { class: "approx" }, "≈ "), h("strong", {}, m?.entry.model ?? "—"), m?.entry.estimate ? h("span", { class: "est" }, " est.") : null]),
                h("td", { class: "muted small" }, pl.passed ? `passed you ${passedText(pl).replace(/^by /, "≤ ").replace(/ at the latest$/, "")}` : h("span", { class: "win" }, "not passed yet")));
            })),
          ),
          h("p", { class: "muted" }, `${hl.title} ${hl.sub}`),
          run.d && !shared && run.m === "daily" ? h("p", { class: "streak" },
            streak > 0 ? `🔥 ${streak}-day streak` : "No streak yet", best > streak ? h("span", { class: "muted" }, ` · best ${best}`) : null,
            h("span", { class: "streak-clock muted" }, " · ", dailyClock())) : null,
          h("div", { class: "share-row" },
            h("button", { class: "btn", onclick: copyImage }, "📸 Copy receipt"),
            h("button", { class: "btn", onclick: copyText }, "📋 Copy text + link"),
            h("button", { class: "btn", onclick: saveImage }, "⬇ Save image"),
            canShare ? h("button", { class: "btn", onclick: nativeShare }, "📤 Share…") : null,
            h("button", { class: "btn ghost", onclick: onRestart }, shared ? "Take it yourself →" : "Play again"),
          ),
          !shared && canReplay(run) ? h("p", { class: "challenge-cta" },
            h("button", { class: "btn", type: "button", onclick: challenge }, "🤺 Challenge a friend: same questions →"),
            h("span", { class: "muted small" }, " They get your exact items and see your score. Nothing goes through a server."),
            challengeBox) : null,
          shared ? null : h("p", { class: "share-to" }, h("span", { class: "muted small" }, "Post it on"),
            POST_TO.map(([name, href]) => h("a", { href, target: "_blank", rel: "noopener noreferrer", title: `Opens ${name} in a new tab` }, `${name} ↗`))),
          fightCta(),
          toast,
        ),
        rc.el,
      ),
      h("h3", { class: "section-title" }, "The fine print"),
      rows.map(({ bench, meta, pl, values }) =>
        h("article", { class: "bench-result", id: `sec-${bench}` },
          h("header", {},
            h("div", {},
              h("h3", {}, meta.category, " ", h("span", { class: "muted" }, `· ${meta.name}`)),
              h("p", { class: "score" }, h("strong", {}, pct(pl.ci.p)), ` (${pl.k % 1 ? pl.k.toFixed(1) : pl.k}/${pl.n}) · 95% range ${pct(pl.ci.lo)}–${pct(pl.ci.hi)}`),
              h("p", { class: "emoji-row", "aria-hidden": "true" }, values.map(emoji).join("")),
            ),
            h("div", { class: "passed" },
              h("span", { class: "muted" }, "AI passed you"),
              h("strong", { class: pl.passed ? "" : "win" }, passedText(pl)),
              pl.passedEarly !== pl.passedLate ? h("span", { class: "muted small" }, `range: ${passedRangeText(pl)}`) : null,
            ),
          ),
          h("p", { class: "quip" }, quip(pl)),
          h("div", { class: "chart", html: timelineSvg(pl, meta) }),
          h("details", { class: "sources" },
            h("summary", {}, "Model scores & sources"),
            h("table", {},
              h("thead", {}, h("tr", {}, h("th", {}, "Model"), h("th", {}, "Released"), h("th", {}, "Score"), h("th", {}, "Setting"), h("th", {}, "Source"))),
              h("tbody", {}, pl.entries.map((e) =>
                h("tr", {},
                  h("td", {}, e.model),
                  h("td", {}, fmtMonth(e.released) + (e.estimated ? " (approx.)" : "")),
                  h("td", {}, `${e.score}%`, e.estimate ? h("span", { class: "est" }, " est.") : null),
                  h("td", {}, e.setting),
                  h("td", {}, e.estimate ? h("span", { class: "muted", title: e.note ?? "" }, "our guess") : [h("a", { href: e.source, target: "_blank", rel: "noopener" }, "link"), e.verified ? "" : " · unverified"]),
                ))),
            ),
            h("p", { class: "muted small" }, `Metric: ${meta.metric}. Models were tested under their own published settings; you were tested zero-shot, timed, with no tools.`),
          ),
        ),
      ),
      h("details", { class: "how" },
        h("summary", {}, "How is this calculated?"),
        h("p", {}, "You answered items drawn at random from the real test sets. Your score is plain accuracy with a 95% Wilson interval, which is why it's a range: with only a few questions the uncertainty is big. Play more (Full mode, or Daily over several days) and it narrows."),
        h("p", {}, "\"AI passed you\" is the release date of the first model on the list whose published score beats yours. Model scores come from their papers and launch posts (linked above). Hollow dots haven't been double-checked yet; dashed dots are our own estimates for benchmarks the labs stopped reporting because everything scores ~95%. ARC numbers for 2025–2026 models come from the ARC Prize leaderboard; SimpleQA numbers from Kaggle and from Epoch AI's SimpleQA Verified runs (CC BY 4.0). Per category, \"≈\" is the model whose score is closest to yours. Overall, we score every model on how likely it is to have produced your exact right/wrong pattern across everything you played (bigger categories count more). Your era (\"late-2026 frontier model\" and so on) is the release period whose models fit you best, each era weighted equally so busy release years don't win by headcount; the bar shows how the fit splits across eras, and \"probably\" means no era has more than half of it. The closest single model is the best fit overall. In a head-to-head, a category goes to whoever has the higher number; \"too close to call\" means the model's score sits inside your 95% interval, so a rematch could flip it. Where a model has no published score for a category, it gets the best score any model had by its release date. With a handful of questions lots of models fit about as well, so we list the ones we can't rule out. The meat grade, streaks, quips and sounds are just for fun and don't affect anything."),
      ),
    ),
  );
  printReceipt(rc, g, animate);
}

/* ---------- challenge screen (a friend's "same questions, your turn" link) ---------- */

/**
 * What a challenge link opens to: their score, their era and per-category grids (no answers),
 * then the button that plays the identical items. `actions[0]` is the main one.
 */
export function renderChallenge(root, scoresData, run, { actions = [], onView, note = null } = {}) {
  currentScores = scoresData;
  const rows = BENCH_ORDER.filter((b) => run.r[b]?.length && scoresData.benchmarks[b]).map((b) => ({
    bench: b, meta: scoresData.benchmarks[b], values: run.r[b], pl: placement(scoresData, b, run.r[b]),
  }));
  const om = overallMatch(rows);
  const n = rows.reduce((s, r) => s + r.values.length, 0);
  const mins = Math.max(1, Math.round((run.t ?? n * 30) / 60));
  document.title = `Beat ${scoreLine(run.r)} · Meatbench`;
  clear(root).append(
    h("section", { class: "results challenge" },
      h("p", { class: "kicker" }, run.d ? `Challenge · Daily #${dailyNumber(run.d)}` : "Challenge"),
      h("h2", { class: "challenge-title" }, "Someone scored ", h("span", { class: "mono" }, scoreLine(run.r)), ". Same questions, your turn."),
      note ? h("p", { class: "banner" }, note) : null,
      om ? eraWall(om.tier, "HUMAN-1 (THE OTHER ONE) · model card", "They're") : null,
      h("table", { class: "match-table challenge-table" },
        h("tbody", {}, rows.map(({ meta, values }) => h("tr", {},
          h("th", {}, meta.category),
          h("td", { class: "duel-grid", "aria-label": `${fmtK(sum(values))} of ${values.length}` }, values.map(emoji).join("")),
          h("td", { class: "mono" }, `${fmtK(sum(values))}/${values.length}`))))),
      h("div", { class: "next-cta" }, actions.map((a, i) =>
        h("button", { class: `btn ${i ? "" : "primary big"}`, type: "button", onclick: a.onclick }, a.label))),
      h("p", { class: "muted small" }, `${n} items · they took ${run.t ? fmtDuration(run.t) : `~${mins} min`}. The answers aren't in the link, only right or wrong. Afterwards you get a head-to-head, item by item.`),
      onView ? h("p", { class: "muted small" }, h("button", { class: "linklike", type: "button", onclick: onView }, "See their full receipt first"), " (spoils nothing but their pride)") : null,
    ),
  );
  window.scrollTo({ top: 0 });
}
