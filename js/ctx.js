// "What's your context window?": a memory-span mini-game framed as an AI spec sheet.
// Tokens flash one at a time, you type them back in order. Start at 3, +1 per success,
// two tries per length. Your span is compared with the memory of language models through
// history (data/context.json, every number sourced).
//
// Exports for main.js: ctxTicket(onStart), playCtx(app), bootCtx(app, hash).
// Pure helpers are exported too, for testing.
// Storage: localStorage "meatbench:ctx" = { n: best span, d: "YYYY-MM-DD" } (this device only).

import { h, clear, fmtDuration, loadMeat, loadLogo, logoMark } from "./ui.js";
import { createRng, randomSeed, sample, hashString, todayUTC } from "./core/rng.js";
import { sfx, confetti, shake, floatText } from "./fx.js";

export const BEST_KEY = "meatbench:ctx";
export const START = 3, MAX = 20, TRIES = 2;
const ON_MS = 750, OFF_MS = 250; // one token per second
const DATA_URL = new URL("../data/context.json", import.meta.url).href;
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Short, common, easy to spell, no homophones or near-duplicates. A deli with a server room.
export const WORDS = [
  "meat", "salt", "bread", "knife", "cheese", "pickle", "onion", "steak", "sauce", "slice",
  "bacon", "lemon", "honey", "pepper", "rice", "butter", "spoon", "fork", "plate", "sugar",
  "model", "token", "data", "cloud", "chip", "robot", "brain", "cable", "laptop", "server",
  "river", "apple", "tiger", "piano", "glass", "frog", "mint", "paper", "train", "mango",
  "candle", "ladder", "window", "garden", "rocket", "pillow", "tulip", "zebra", "violin", "castle",
  "jacket", "camel", "pencil", "basket", "kettle", "wallet", "mirror", "carpet", "bucket", "magnet",
];

/* ---------------- pure helpers ---------------- */

/** One typed word in canonical form: lowercase letters only, no SentencePiece "▁". */
export const norm = (w) => String(w).toLowerCase().replace(/▁/g, "").replace(/[^a-z]/g, "");

/** Split an answer on spaces, commas and similar; drop empties. */
export function parseAnswer(text) {
  return String(text ?? "").split(/[\s,;./|+]+/).map(norm).filter(Boolean);
}

/** Position-by-position check. ok = every position right (extra words at the end are ignored). */
export function gradeAttempt(seq, typed) {
  const marks = seq.map((w, i) => typed[i] === w);
  const correct = marks.filter(Boolean).length;
  const miss = marks.indexOf(false);
  return { marks, correct, prefix: miss === -1 ? seq.length : miss, ok: miss === -1 };
}

/** Longest span recalled: longest fully right length, else the longest right-from-the-start run. */
export function spanOf(attempts) {
  let n = 0;
  for (const a of attempts) {
    const miss = a.marks.indexOf(false);
    n = Math.max(n, miss === -1 ? a.marks.length : miss);
  }
  return n;
}

/** Share of all shown tokens you put back in the right slot, 0..100. */
export function accuracyOf(attempts) {
  const total = attempts.reduce((s, a) => s + a.marks.length, 0);
  const right = attempts.reduce((s, a) => s + a.marks.filter(Boolean).length, 0);
  return total ? Math.round((right / total) * 100) : 0;
}

/** Recall by position (start / middle / end thirds), as [s, m, e] percentages, or null with too little data. */
export function positionRecall(attempts) {
  const hit = [0, 0, 0], all = [0, 0, 0];
  for (const a of attempts) {
    const L = a.marks.length;
    if (L < 3) continue;
    a.marks.forEach((ok, i) => {
      const b = i < L / 3 ? 0 : i >= (2 * L) / 3 ? 2 : 1;
      all[b]++;
      if (ok) hit[b]++;
    });
  }
  if (all.some((x) => !x)) return null;
  return hit.map((x, i) => Math.round((x / all[i]) * 100));
}

/** "Effective context": your span discounted by how often you actually got tokens back. A joke with a formula. */
export function effectiveOf(n, acc) {
  return Math.max(0, Math.min(n, Math.round((n * acc) / 100)));
}

/** Released models in date order (claims of unreleased models are left out). */
const released = (data) => data.models.filter((m) => !m.claim).sort((a, b) => a.date.localeCompare(b.date));

/** The first model, by date, whose window is bigger than n. */
export function passedBy(data, n) {
  return released(data).find((m) => m.tokens > n) ?? null;
}

/** The biggest window in a released model. */
export function frontierOf(data) {
  return data.models.find((m) => m.frontier) ?? released(data).reduce((a, b) => (b.tokens > a.tokens ? b : a));
}

export const yearOf = (m) => m.date.slice(0, 4);

export function fmtTokens(t) {
  if (t >= 1e6) return `${+(t / 1e6).toFixed(1)}M`;
  if (t >= 1e5) return `${+(t / 1e3).toFixed(0)}K`;
  return t.toLocaleString("en-US");
}

/** 1428571 -> "1.4 million", 2048 -> "2,048". */
export function fmtTimes(x) {
  if (x >= 1e9) return `${+(x / 1e9).toFixed(1)} billion`;
  if (x >= 1e6) return `${+(x / 1e6).toFixed(1)} million`;
  return Math.round(x).toLocaleString("en-US");
}

/** Ladder bar width (0..1) on a log scale from 1 to 100M tokens. */
export const barWidth = (t) => (t <= 0 ? 0 : Math.min(1, Math.max(0.015, Math.log10(t) / 8)));

/** Cosmetic grade for the stamp. */
export function ctxGrade(n) {
  if (n >= 9) return { name: "LONG CONTEXT", sub: "Suspiciously good. Chunking?", cls: "a5" };
  if (n >= 7) return { name: "PRIME CUT", sub: "Textbook 7 ± 2", cls: "prime" };
  if (n >= 5) return { name: "CHOICE", sub: "Standard deli context", cls: "choice" };
  if (n >= 3) return { name: "SELECT", sub: "Cowan would nod", cls: "select" };
  return { name: "GROUND CHUCK", sub: "Bigram-class memory", cls: "ground" };
}

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

export function encodeCtx(r) {
  const o = { v: 1, n: r.n, t: r.t, a: r.a, e: r.e };
  if (r.p) o.p = r.p;
  if (r.g?.length) o.g = r.g;
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))));
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Parse and sanitize a shared result. Returns null for anything that isn't a v1 result. */
export function decodeCtx(str) {
  try {
    if (typeof str !== "string" || str.length > 1500) return null;
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
    if (!o || typeof o !== "object" || o.v !== 1 || !Number.isFinite(Number(o.n))) return null;
    const n = clampInt(o.n, 0, MAX);
    const r = { v: 1, n, t: clampInt(o.t, 0, 3600), a: clampInt(o.a, 0, 100), e: 0, p: null };
    r.e = o.e === undefined ? n : clampInt(o.e, 0, n);
    if (Array.isArray(o.p) && o.p.length === 3) r.p = o.p.map((x) => clampInt(x, 0, 100));
    if (Array.isArray(o.g)) r.g = o.g.filter((x) => typeof x === "string" && /^[01]{1,20}$/.test(x)).slice(0, 40);
    return r;
  } catch {
    return null;
  }
}

/* ---------------- data & storage ---------------- */

let dataP = null;
export function loadCtxData() {
  dataP ??= fetch(DATA_URL).then((r) => {
    if (!r.ok) throw new Error(`context.json: ${r.status}`);
    return r.json();
  });
  dataP.catch(() => { dataP = null; });
  return dataP;
}

function getBest() {
  try { const v = JSON.parse(localStorage.getItem(BEST_KEY)); return v && Number.isFinite(v.n) ? v : null; } catch { return null; }
}
function setBest(n) {
  try {
    const old = getBest();
    if (!old || n > old.n) localStorage.setItem(BEST_KEY, JSON.stringify({ n, d: todayUTC() }));
    return !old || n > old.n;
  } catch { return false; }
}

/** Back to the landing page: through main.js's own Home link if it's there. */
function goHome() {
  const home = document.getElementById("home");
  if (home) home.click();
  else location.assign("./");
}

/* ---------------- landing ticket ---------------- */

export function ctxTicket(onStart) {
  const best = getBest();
  return h("button", { class: "ticket ctx-ticket", type: "button", onclick: () => { sfx.click(); onStart?.(); } },
    h("span", { class: "ticket-tag" }, "Side dish · memory test"),
    h("span", { class: "ticket-title" }, "Context window"),
    h("span", { class: "ticket-time" }, best ? `~2 min · your best: ${best.n} tokens` : "~2 min"),
    h("span", { class: "ctx-ticket-chips", "aria-hidden": "true" },
      ["meat", "ing", "the"].map((w, i) => h("span", { class: "ctx-mini" }, i === 1 ? "" : h("i", {}, "▁"), w))),
    h("span", { class: "ticket-desc" }, "Tokens flash, you type them back. GPT-1 held 512. Let's see how many fit in you."));
}

/* ---------------- the game ---------------- */

const tokenChip = (w, cls = "") => h("span", { class: `ctx-token ${cls}` }, h("span", { class: "ctx-sp", "aria-hidden": "true" }, "▁"), w);

export async function playCtx(app) {
  history.replaceState(null, "", location.pathname);
  document.title = "Context window test · Meatbench";
  clear(app).append(h("p", { class: "loading" }, "Allocating context… (all 7 slots of it)"));
  let data;
  try { data = await loadCtxData(); } catch (err) { return loadError(app, err); }
  if (!app.isConnected) return;
  intro(app, data);
}

function loadError(app, err) {
  clear(app).append(h("p", {}, "Couldn't load the model data. ", String(err?.message ?? err)),
    h("button", { class: "btn", type: "button", onclick: goHome }, "Back to Meatbench"));
}

function intro(app, data, note = null) {
  window.scrollTo({ top: 0 });
  const start = h("button", { class: "btn primary big", type: "button", onclick: () => { sfx.click(); runTest(app, data); } }, "Start the test →");
  const practice = h("button", { class: "btn", type: "button", onclick: () => { sfx.click(); runPractice(app, data); } }, "Practice round (2 tokens)");
  clear(app).append(h("section", { class: "ctx" },
    h("div", { class: "q-card ctx-intro" },
      h("p", { class: "kicker" }, "HUMAN-1 · Context window test"),
      h("h2", { class: "ctx-title" }, "What's your context window?"),
      h("p", {}, "Every model ships with a spec sheet. Yours is missing a line. Let's measure it."),
      h("div", { class: "ctx-demo", "aria-hidden": "true" }, ["meat", "salt", "rye"].map((w) => tokenChip(w))),
      h("ol", { class: "ctx-rules" },
        h("li", {}, "Tokens appear one at a time, about one per second."),
        h("li", {}, "When they stop, type them back in order. Spaces or commas, any case."),
        h("li", {}, "Starts at 3 tokens. Get it right and the window grows by one."),
        h("li", {}, "Two tries per length. Miss both and your context is full.")),
      h("p", { class: "muted small" }, "No writing them down. The models don't get a notepad either. (Some do. Different benchmark.)"),
      note ? h("p", { class: "ctx-note", role: "status" }, note) : null,
      h("div", { class: "ctx-actions" }, start, practice),
    )));
  start.focus();
}

/** The run screen: a small HUD and a stage that trials draw into. */
function runScreen(app, label) {
  const status = h("span", { class: "ctx-status" });
  const quit = h("button", {
    class: "btn ghost small hud-quit", type: "button", title: "Leave the test",
    onclick: () => { if (window.confirm("Leave the test? Your context will be lost. Fittingly.")) goHome(); },
  }, "Quit");
  const stage = h("div", { class: "q-card ctx-stage" });
  clear(app).append(h("section", { class: "ctx" },
    h("div", { class: "hud ctx-hud" }, h("div", { class: "hud-top" }, h("span", { class: "round-label" }, label), h("span", { class: "hud-right" }, status, quit))),
    stage));
  return { stage, status };
}

async function runPractice(app, data) {
  const { stage, status } = runScreen(app, "Practice · doesn't count");
  status.textContent = "2 tokens";
  const seq = sample(WORDS, 2, createRng(randomSeed()));
  const res = await trial(stage, seq, { practice: true });
  if (!res) return;
  intro(app, data, res.ok ? "Practice: 2 of 2. Warmed up. The real one starts at 3." : `Practice: ${res.correct} of 2. It was "${seq.join(" ")}". No pressure. Well, some.`);
}

async function runTest(app, data) {
  const rng = createRng(randomSeed());
  const t0 = performance.now();
  const attempts = [];
  let len = START, fails = 0, lastSeq = [];
  const { stage, status } = runScreen(app, "Context window test");
  while (len <= MAX) {
    status.textContent = `${len} tokens · try ${fails + 1}/${TRIES} · best ${spanOf(attempts)}`;
    // no word from the previous sequence, so an old token can't masquerade as a new one
    const pool = WORDS.filter((w) => !lastSeq.includes(w));
    const seq = sample(pool, len, rng);
    lastSeq = seq;
    const lastTry = fails + 1 >= TRIES;
    const res = await trial(stage, seq, { lastTry, atMax: len === MAX });
    if (!res) return; // left mid-test
    attempts.push({ len, marks: res.marks });
    if (res.ok) { len++; fails = 0; } else if (++fails >= TRIES) break;
  }
  const n = spanOf(attempts), a = accuracyOf(attempts);
  const r = { v: 1, n, t: Math.round((performance.now() - t0) / 1000), a, e: effectiveOf(n, a), p: positionRecall(attempts),
    g: attempts.map((x) => x.marks.map((m) => (m ? "1" : "0")).join("")) };
  const isBest = setBest(n);
  history.replaceState({ own: true }, "", `${location.pathname}#w=${encodeCtx(r)}`);
  renderCtxResult(app, data, r, { animate: true, isBest });
}

/**
 * One trial: get ready, flash the tokens, take the answer, show what was right.
 * Resolves to { ok, correct, marks } once the player moves on, or null if the screen went away.
 */
async function trial(stage, seq, { practice = false, lastTry = false, atMax = false } = {}) {
  const alive = () => stage.isConnected;
  const L = seq.length;

  // 1. get ready
  const live = h("p", { class: "ctx-live", "aria-live": "assertive", "aria-atomic": "true" });
  const dots = h("div", { class: "ctx-dots", "aria-hidden": "true" }, seq.map(() => h("span", {})));
  const slot = h("div", { class: "ctx-slot" }, h("p", { class: "ctx-ready" }, `${L} tokens incoming`));
  clear(stage).append(h("p", { class: "kicker subtle" }, practice ? "Practice" : `Context: ${L} tokens`), slot, dots, live);
  live.textContent = `${L} tokens incoming. Get ready.`;
  sfx.whoosh();
  await wait(1100);
  if (!alive()) return null;

  // 2. reveal, one per second (no pop animation with reduced motion; same timing)
  const still = reducedMotion();
  for (let i = 0; i < L; i++) {
    clear(slot).append(tokenChip(seq[i], still ? "" : "flash"));
    dots.children[i].className = "on";
    live.textContent = seq[i];
    sfx.click();
    await wait(ON_MS);
    if (!alive()) return null;
    clear(slot);
    live.textContent = "";
    await wait(OFF_MS);
    if (!alive()) return null;
  }

  // 3. recall
  return new Promise((resolve) => {
    const hint = h("p", { class: "muted small", id: "ctx-hint" }, "Spaces or commas between words. Case doesn't matter.");
    const input = h("input", {
      class: "answer-input ctx-input", type: "text", id: "ctx-answer", autocomplete: "off", autocapitalize: "none",
      autocorrect: "off", spellcheck: "false", enterkeyhint: "done", "aria-describedby": "ctx-hint",
    });
    const submit = h("button", { class: "btn primary", type: "submit" }, "Submit context");
    const form = h("form", { class: "ctx-form" },
      h("label", { class: "ctx-label", for: "ctx-answer" }, `Type the ${L} tokens, in order`),
      h("div", { class: "answer-row" }, input, submit), hint);
    clear(slot).append(form);
    live.textContent = `Your turn. Type the ${L} tokens in order.`;
    input.focus();

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const typed = parseAnswer(input.value);
      if (!typed.length) { hint.textContent = "Type something. Even a guess. The models always do."; shake(input); input.focus(); return; }
      const g = gradeAttempt(seq, typed);
      feedback(g, typed);
    });

    function feedback(g, typed) {
      const msg = g.ok
        ? practice ? "Context retained." : atMax ? `All ${L}. That's the end of the test, not of your talent.` : `Context retained. Window grows to ${L + 1}.`
        : practice ? "Context dropped." : lastTry ? "Context window full." : `Context dropped. One more try at ${L}.`;
      const next = h("button", { class: "btn primary", type: "button" },
        practice ? "Back to the briefing →" : !g.ok && lastTry || atMax && g.ok ? "See your spec sheet →" : "Next →");
      const chips = h("ol", { class: "ctx-check", "aria-label": "Your answer, position by position" },
        seq.map((w, i) => h("li", { class: g.marks[i] ? "ok" : "bad" },
          tokenChip(w),
          h("span", { class: "ctx-typed" }, g.marks[i] ? "✓" : typed[i] ? `you: ${typed[i]}` : "missing"))));
      const verdict = h("p", { class: `ctx-verdict ${g.ok ? "win" : "lose"}` }, `${g.correct}/${L} in the right slot. ${msg}`);
      clear(slot).append(verdict, chips, h("div", { class: "ctx-actions" }, next));
      live.textContent = `${g.correct} of ${L} right. ${msg}`;
      dots.remove();
      if (g.ok) { sfx.correct(); floatText(verdict, `+1 token`, "up"); }
      else if (lastTry || practice) { sfx.wrong(); shake(chips); }
      else { sfx.tryAgain(); shake(chips); }
      next.addEventListener("click", () => { sfx.click(); resolve(g); });
      next.focus();
    }
  });
}

/* ---------------- result ---------------- */

const SITE_NOTE = "Tokens flash, you type them back · meatbench.github.io";

function shareUrl(r) {
  return `${new URL("r/ctx/", new URL(".", location.href)).href}#w=${encodeCtx(r)}`;
}

/** Wordle-style staircase: one row per try, one square per token (🟩 right slot, 🟥 wrong). Long runs keep the last rows. */
export function ctxGrid(r, maxRows = Infinity) {
  if (!r.g?.length) return [];
  const rows = r.g.map((bits) => [...bits].map((b) => (b === "1" ? "🟩" : "🟥")).join(""));
  return rows.length > maxRows ? ["…", ...rows.slice(-maxRows)] : rows;
}

export function shareText(data, r, url) {
  const p = passedBy(data, r.n);
  const gpt1 = data.models.find((m) => m.id === "gpt-1");
  const lines = [`🧠 My context window: ${r.n} token${r.n === 1 ? "" : "s"}`, ...ctxGrid(r, 6)];
  if (p) lines.push(`AI passed me in ${yearOf(p)} (${p.name}, ${fmtTokens(p.tokens)} tokens).${gpt1 && p !== gpt1 ? ` GPT-1 had ${gpt1.tokens}.` : ""}`);
  lines.push(`What's yours? ${url}`);
  return lines.join("\n");
}

function orderNo(r) {
  return String(hashString(JSON.stringify(r)) % 10000).padStart(4, "0");
}

/** Recall line text, e.g. "100 / 62 / 90%". */
const recallText = (p) => (p ? `${p[0]} / ${p[1]} / ${p[2]}%` : "n/a");
const lostMiddle = (p) => p && p[1] < Math.min(p[0], p[2]);

function receipt(data, r, g) {
  const line = (left, right, cls = "") => h("div", { class: `r-line ${cls}` }, h("span", {}, left), h("span", { class: "r-dots", "aria-hidden": "true" }), h("span", {}, right));
  const p = passedBy(data, r.n), f = frontierOf(data);
  return h("div", { class: "receipt-wrap" }, h("div", { class: "receipt ctx-receipt" },
    h("div", { class: "r-head" }, h("div", { class: "r-logo" }, logoMark(), "MEATBENCH DELI"), h("div", {}, "Context, sliced thin")),
    h("div", { class: "r-meta" }, h("span", {}, `ORDER #${orderNo(r)}`), h("span", {}, "HUMAN-1 · CONTEXT")),
    h("hr", { class: "r-sep" }),
    line("CONTEXT WINDOW", `${r.n} TOKENS`, "r-total"),
    line("EFFECTIVE CONTEXT", String(r.e), "r-item"),
    h("div", { class: "r-line r-sub" }, h("span", {}, lostMiddle(r.p) ? "  (lost in the middle)" : r.e < r.n ? "  (lost somewhere)" : "  (no needle lost)")),
    line("RECALL START/MID/END", recallText(r.p)),
    line("SLOT ACCURACY", `${r.a}%`),
    r.t ? line("TIME AT COUNTER", fmtDuration(r.t)) : null,
    line("PARAMETERS", "86B NEURONS"),
    line("POWER DRAW", "20 W"),
    h("hr", { class: "r-sep" }),
    p ? line("AI PASSED YOU", yearOf(p), "r-total") : null,
    p ? line(`  ${p.name}`, `${fmtTokens(p.tokens)} TOK`, "r-sub") : null,
    line(`VS ${f.name.toUpperCase()}`, `${fmtTimes(f.tokens / Math.max(1, r.n))}× SMALLER`, "r-sub"),
    h("div", { class: `stamp ${g.cls}`, "aria-label": `Grade: ${g.name}` },
      h("span", { class: "stamp-top" }, "MEATBENCH GRADE"), h("strong", {}, g.name), h("span", { class: "stamp-sub" }, g.sub)),
    h("div", { class: "r-foot" }, "THANK YOU FOR FORGETTING", h("div", { class: "r-barcode", "aria-hidden": "true" }))));
}

/** Every model and human estimate on one log-scale ladder, with you slotted in. */
function ladder(data, r) {
  const p = passedBy(data, r.n);
  const rows = [
    ...data.models.map((m) => ({ ...m, kind: m.claim ? "claim" : "model" })),
    ...data.humans.map((m) => ({ ...m, kind: "human" })),
    { id: "you", name: "You (HUMAN-1)", date: todayUTC().slice(0, 7), tokens: r.n, kind: "you" },
  ].sort((a, b) => a.tokens - b.tokens || (a.kind === "you" ? -1 : b.kind === "you" ? 1 : a.date.localeCompare(b.date)));
  return h("ol", { class: "ctx-ladder" }, rows.map((m) =>
    h("li", { class: `ctx-rung ${m.kind}${m === p || m.id === p?.id ? " ctx-passed" : ""}` },
      h("span", { class: "ctx-rung-name" },
        h("strong", {}, m.name), " ", h("span", { class: "muted" }, m.kind === "you" ? "today" : yearOf(m)),
        m.estimate ? h("span", { class: "est", title: m.note }, " est.") : null,
        m.kind === "claim" ? h("span", { class: "est", title: m.note }, " claim, unreleased") : null,
        m.kind === "human" ? h("span", { class: "est", title: m.note }, " items, not tokens") : null,
        m.id === p?.id ? h("span", { class: "sota-tag" }, "PASSED YOU") : null),
      h("span", { class: "ctx-bar", style: { "--w": barWidth(m.tokens) } }),
      h("span", { class: "ctx-rung-n mono" }, fmtTokens(m.tokens)))));
}

function sourcesTable(data) {
  const all = [...data.models, ...data.humans];
  return h("details", { class: "sources" },
    h("summary", {}, "Numbers & sources"),
    h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Model"), h("th", {}, "Date"), h("th", {}, "Context"), h("th", {}, "Note"), h("th", {}, "Source"))),
      h("tbody", {}, all.map((m) => h("tr", {},
        h("td", {}, m.name),
        h("td", {}, m.date),
        h("td", { class: "mono" }, fmtTokens(m.tokens), m.estimate ? h("span", { class: "est" }, " est.") : null),
        h("td", { class: "small" }, m.note),
        h("td", {}, h("a", { href: m.source, target: "_blank", rel: "noopener", title: m.cite }, "link")))))),
    h("p", { class: "muted small" }, "\"est.\" means the number follows a convention or a training detail rather than a stated context window: an n-gram model sees n−1 previous words, and an LSTM's training window isn't a hard limit. Older models count words, newer ones count subword tokens (a word is often 1–2 of them). Human span is measured in items or chunks, not tokens. Close enough for a deli."));
}

export function renderCtxResult(app, data, r, { shared = false, animate = false, isBest = false } = {}) {
  window.scrollTo({ top: 0 });
  const p = passedBy(data, r.n), f = frontierOf(data), g = ctxGrade(r.n);
  const miller = data.humans.find((x) => x.id === "miller-1956"), cowan = data.humans.find((x) => x.id === "cowan-2001");
  const url = shareUrl(r);
  const text = shareText(data, r, url);
  document.title = `Context window: ${r.n} tokens · Meatbench`;

  const toast = h("p", { class: "toast", "aria-live": "polite" });
  const say = (msg) => { toast.textContent = msg; setTimeout(() => (toast.textContent = ""), 2500); };
  let cardBlob = null;
  const card = () => (cardBlob ??= drawCtxCard(data, r).then((c) => new Promise((res) => c.toBlob(res, "image/png"))));
  const download = (blob) => h("a", { href: URL.createObjectURL(blob), download: "meatbench-context.png" }).click();
  const copyText = async () => {
    try { await navigator.clipboard.writeText(text); say("Copied!"); sfx.click(); } catch { say("Couldn't copy. Select the link manually."); }
  };
  const copyImage = async () => {
    const blob = await card();
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); say("Card copied as image!"); }
    catch { download(blob); say("Card downloaded."); }
    sfx.print();
  };
  const saveImage = async () => { download(await card()); say("Card saved."); sfx.print(); };
  const canShare = typeof navigator.share === "function";
  if (canShare) card();
  const nativeShare = async () => {
    try {
      const file = new File([await card()], "meatbench-context.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text });
      else await navigator.share({ text: text.replace(url, "").trim(), url });
    } catch (err) { if (err?.name !== "AbortError") say("Couldn't open sharing. Try Copy text + link."); }
  };
  const enc = encodeURIComponent;
  // plain links: nothing loads until clicked
  const POST_TO = [["X", `https://x.com/intent/post?text=${enc(text)}`], ["Bluesky", `https://bsky.app/intent/compose?text=${enc(text)}`]];

  const headline = p
    ? [h("h2", { class: "headline-title" }, "AI passed you in ", h("mark", {}, yearOf(p)), "."),
      h("p", {}, h("strong", {}, p.name), ` (${p.org}) held ${fmtTokens(p.tokens)} token${p.tokens === 1 ? "" : "s"} of context`, p.estimate ? h("span", { class: "est", title: p.note }, " (est.)") : null, `. You held ${r.n}.`)]
    : [h("h2", { class: "headline-title" }, "Nothing on file beats you."), h("p", {}, "Please email us your weights.")];

  const big = h("p", { class: "ctx-big" }, h("span", { class: "ctx-big-label" }, "Context window"), h("strong", {}, String(r.n)), h("span", {}, r.n === 1 ? "token" : "tokens"));

  clear(app).append(h("section", { class: "results ctx ctx-results" },
    shared ? h("p", { class: "banner" }, "Someone shared their context window with you.") : null,
    h("div", { class: "results-top" },
      h("div", { class: "results-intro" },
        h("p", { class: "kicker" }, "HUMAN-1 · spec sheet"),
        big,
        isBest && !shared && r.n > 0 ? h("p", { class: "streak" }, "New personal best. Stored on this device only.") : null,
        headline,
        h("p", { class: "ctx-times" }, `You are ${fmtTimes(f.tokens / Math.max(1, r.n))}× smaller than ${f.name} (${fmtTokens(f.tokens)} tokens, ${yearOf(f)}).`),
        h("p", { class: "muted small" },
          `For the record: ${miller ? `Miller (1956) put human span at 7 ± 2 items` : ""}${cowan ? `, Cowan (2001) at about 4 chunks` : ""}. They counted items, not tokens. So did we.`),
        r.g?.length ? h("figure", { class: "share-grid" },
          h("pre", { "aria-label": "Your tries, token by token" }, ctxGrid(r).join(String.fromCharCode(10))),
          shared ? null : h("button", { class: "btn primary", type: "button", onclick: copyText }, "🟩 Copy grid")) : null,
        h("div", { class: "share-row" },
          h("button", { class: "btn", type: "button", onclick: copyImage }, "📸 Copy card"),
          h("button", { class: "btn", type: "button", onclick: copyText }, "📋 Copy text + link"),
          h("button", { class: "btn", type: "button", onclick: saveImage }, "⬇ Save image"),
          canShare ? h("button", { class: "btn", type: "button", onclick: nativeShare }, "📤 Share…") : null),
        shared ? null : h("p", { class: "share-to" }, h("span", { class: "muted small" }, "Post it on"),
          POST_TO.map(([name, href]) => h("a", { href, target: "_blank", rel: "noopener noreferrer", title: `Opens ${name} in a new tab` }, `${name} ↗`))),
        h("div", { class: "share-row" },
          h("button", { class: shared ? "btn primary" : "btn", type: "button", onclick: () => { sfx.click(); playCtx(app); } }, shared ? "Measure yours →" : "Try again"),
          h("button", { class: "btn ghost", type: "button", onclick: goHome }, "Back to Meatbench")),
        toast),
      receipt(data, r, g)),
    h("h3", { class: "section-title" }, "The memory ladder"),
    h("p", { class: "muted small" }, "How much text each language model could look back on when guessing the next word. Log scale, or you'd be invisible."),
    ladder(data, r),
    sourcesTable(data),
    h("details", { class: "how" },
      h("summary", {}, "How is this measured?"),
      h("p", {}, `Your context window is the longest run you typed back perfectly, in order (a serial-recall span test). Lengths start at ${START} and grow by one; you get ${TRIES} tries per length. If you never got a full run, it's the longest correct start you managed.`),
      h("p", {}, "Slot accuracy is the share of all shown tokens you put back in the right position. Recall start/mid/end splits each run into thirds. Like long-context models (Liu et al. 2023, \"Lost in the Middle\"), people usually remember the start and end best. \"Effective context\" is your span times your slot accuracy, rounded. It's a joke with a formula."),
      h("p", {}, "\"AI passed you\" is the first model, by date, whose context is bigger than your span. Unreleased research claims don't count. The stamp is just for fun."),
      data.refs?.["lost-in-the-middle"] ? h("p", { class: "small" }, h("a", { href: data.refs["lost-in-the-middle"].source, target: "_blank", rel: "noopener" }, data.refs["lost-in-the-middle"].cite)) : null),
  ));

  if (animate && !reducedMotion()) {
    sfx.stamp();
    if (r.n >= 7) setTimeout(() => confetti(big, { count: r.n >= 9 ? 60 : 30 }), 150);
  }
}

/* ---------------- share card (canvas, 1080 wide) ---------------- */

const STAMP_INK = { a5: "#8a6206", prime: "#c3241b", choice: "#2e7d4f", select: "#285aa0", ground: "#6e503c" };

export async function drawCtxCard(data, r) {
  try { await Promise.all([document.fonts.load('700 30px "Plex Mono"'), document.fonts.load('400 30px "Plex Mono"'), document.fonts.load('800 60px "Bricolage"')]); } catch { /* fall back */ }
  const W = 1080, H = 1640;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  const mono = (w, s) => `${w} ${s}px "Plex Mono", ui-monospace, Consolas, monospace`;
  const disp = (w, s) => `${w} ${s}px "Bricolage", ui-sans-serif, system-ui, sans-serif`;
  const p = passedBy(data, r.n), f = frontierOf(data), g = ctxGrade(r.n);

  const meat = await loadMeat();
  x.fillStyle = "#7a1e19"; x.fillRect(0, 0, W, H);
  if (meat) {
    const s = Math.max(W / meat.width, H / meat.height);
    x.drawImage(meat, (W - meat.width * s) / 2, (H - meat.height * s) / 2, meat.width * s, meat.height * s);
  }
  x.fillStyle = "rgba(12,4,3,0.18)"; x.fillRect(0, 0, W, H);
  x.save(); x.translate(W / 2, H / 2); x.rotate(-0.018); x.translate(-W / 2, -H / 2);

  const px = 110, pw = W - 220, top = 60, bottom = H - 70;
  x.fillStyle = "#fbf6ec";
  x.beginPath();
  x.moveTo(px, top); x.lineTo(px + pw, top); x.lineTo(px + pw, bottom);
  for (let i = px + pw; i > px; i -= 24) { x.lineTo(i - 12, bottom - 12); x.lineTo(i - 24, bottom); }
  x.closePath();
  x.shadowColor = "rgba(0,0,0,0.45)"; x.shadowBlur = 40; x.shadowOffsetY = 16;
  x.fill();
  x.shadowColor = "transparent";

  const ink = "#2a1d17", muted = "#7a6656", accent = "#c3352b", green = "#2e7d4f";
  const L = px + 50, R = px + pw - 50;
  const fit = (s, max, font) => { x.font = font; let t = s; while (x.measureText(t).width > max && t.length > 4) t = t.slice(0, -2) + "…"; return t; };
  let y = top + 90;
  x.fillStyle = ink; x.textAlign = "center"; x.font = disp(800, 52);
  const logo = await loadLogo();
  if (logo) {
    const s = 66, gap = 14, label = "MEATBENCH DELI", x0 = W / 2 - (s + gap + x.measureText(label).width) / 2;
    x.drawImage(logo, x0, y - 52, s, s);
    x.textAlign = "left"; x.fillText(label, x0 + s + gap, y); x.textAlign = "center";
  } else x.fillText("MEATBENCH DELI", W / 2, y);
  y += 44; x.font = mono(400, 24); x.fillStyle = muted;
  x.fillText(`HUMAN-1 · CONTEXT WINDOW TEST · ORDER #${orderNo(r)}`, W / 2, y);

  y += 70; x.font = mono(700, 26); x.fillStyle = muted; x.fillText("MY CONTEXT WINDOW", W / 2, y);
  y += 190; x.fillStyle = accent; x.font = disp(800, 220); x.fontStretch = "condensed";
  x.fillText(String(r.n), W / 2, y); x.fontStretch = "normal";
  y += 52; x.font = mono(700, 38); x.fillStyle = ink; x.fillText(r.n === 1 ? "TOKEN" : "TOKENS", W / 2, y);
  y += 74; x.font = disp(800, 46); x.fillStyle = ink;
  x.fillText(p ? `AI passed me in ${yearOf(p)}` : "No model on file beats me", W / 2, y);
  if (p) { y += 40; x.fillStyle = muted; x.fillText(fit(`${p.name.toUpperCase()} · ${fmtTokens(p.tokens)} TOKENS${p.estimate ? " (EST.)" : ""}`, R - L, mono(400, 24)), W / 2, y); }
  y += 40;
  const dash = () => { x.strokeStyle = muted; x.lineWidth = 2; x.setLineDash([10, 8]); x.beginPath(); x.moveTo(L, y); x.lineTo(R, y); x.stroke(); x.setLineDash([]); };
  dash(); y += 50;

  // mini ladder: a handful of rungs and you, log scale
  // short labels for the card
  const pick = { "shannon-bigram": "Shannon bigram", "tangora-trigram": "IBM trigram", "brants-5gram": "Google 5-gram", "bengio-nplm": "Bengio NPLM", "zaremba-lstm": "LSTM (Zaremba)", "gpt-1": "GPT-1", "gpt-3": "GPT-3", "gpt-4": "GPT-4", "gemini-1-5-pro-2m": "Gemini 1.5 Pro", "llama-4-scout": "Llama 4 Scout" };
  const rungs = [...data.models.filter((m) => pick[m.id]), { name: "ME", tokens: r.n, you: true }]
    .sort((a, b) => a.tokens - b.tokens || (a.you ? -1 : 1));
  const nameW = 300, numW = 110, barL = L + nameW, barMax = R - numW - barL - 10;
  for (const m of rungs) {
    x.textAlign = "left"; x.font = mono(m.you ? 700 : 400, 22); x.fillStyle = m.you ? accent : ink;
    x.fillText(fit(m.you ? "ME (HUMAN-1)" : `${pick[m.id]}${m.estimate ? "*" : ""}`, nameW - 16, x.font), L, y);
    x.fillStyle = m.you ? accent : m.id === p?.id ? green : "#cdbb9e";
    x.fillRect(barL, y - 16, Math.max(4, barWidth(m.tokens) * barMax), 16);
    x.textAlign = "right"; x.fillStyle = m.you ? accent : muted; x.font = mono(700, 22);
    x.fillText(fmtTokens(m.tokens), R, y);
    y += 34;
  }
  x.textAlign = "left"; x.font = mono(400, 17); x.fillStyle = muted;
  x.fillText("* n-gram / training-window convention, see sources · log scale", L, y);
  y += 24; dash(); y += 52;

  const row = (left, right, font, color = ink, rightColor = color) => {
    x.font = font; x.textAlign = "left"; x.fillStyle = color; x.fillText(left, L, y);
    x.textAlign = "right"; x.fillStyle = rightColor; x.fillText(right, R, y);
    const lw = x.measureText(right).width; x.textAlign = "left";
    const used = x.measureText(left).width;
    x.fillStyle = muted;
    for (let d = L + used + 14; d < R - lw - 14; d += 14) x.fillRect(d, y - 6, 3, 3);
  };
  row("EFFECTIVE CONTEXT", `${r.e}${lostMiddle(r.p) ? " (LOST IN THE MIDDLE)" : ""}`, mono(700, 26)); y += 42;
  row("RECALL START/MID/END", recallText(r.p), mono(400, 24), muted, ink); y += 40;
  row("SLOT ACCURACY", `${r.a}%`, mono(400, 24), muted, ink); y += 40;
  if (r.t) { row("TIME AT COUNTER", fmtDuration(r.t), mono(400, 24), muted, ink); y += 40; }
  row(`VS ${f.name.toUpperCase()}`, `${fmtTimes(f.tokens / Math.max(1, r.n))}× SMALLER`, mono(700, 24), ink, accent);

  // the stamp
  x.save();
  x.translate(W / 2 + 140, y + 118);
  x.rotate(-0.14);
  x.globalCompositeOperation = "multiply"; x.globalAlpha = 0.92;
  const ink2 = STAMP_INK[g.cls];
  x.strokeStyle = ink2; x.lineWidth = 9; x.strokeRect(-190, -80, 380, 160);
  x.fillStyle = ink2; x.textAlign = "center";
  x.font = mono(700, 17); x.fillText("MEATBENCH GRADE", 0, -46);
  let size = 96;
  do { x.font = disp(800, size); x.fontStretch = "condensed"; size -= 4; } while (x.measureText(g.name).width > 340 && size > 36);
  x.fillText(g.name, 0, 30); x.fontStretch = "normal";
  x.font = mono(700, 14); x.fillText(g.sub.toUpperCase().slice(0, 34), 0, 62);
  x.restore();
  x.restore(); // receipt tilt

  x.fillStyle = "rgba(11,7,6,0.86)"; x.fillRect(0, H - 46, W, 46);
  x.textAlign = "center"; x.fillStyle = "#f6ecdc"; x.font = mono(400, 21);
  x.fillText(SITE_NOTE, W / 2, H - 16);
  return c;
}

/* ---------------- shared links ---------------- */

/** If the hash is a shared context result (#w=...), render it and return true. */
export function bootCtx(app, hash = location.hash) {
  const m = String(hash ?? "").match(/^#w=([\w-]+)/);
  const r = m && decodeCtx(m[1]);
  if (!r) return false;
  const own = !!history.state?.own;
  clear(app).append(h("p", { class: "loading" }, "Reheating someone's context…"));
  loadCtxData().then(
    (data) => { if (app.isConnected) renderCtxResult(app, data, r, { shared: !own, animate: !own }); },
    (err) => loadError(app, err));
  return true;
}
