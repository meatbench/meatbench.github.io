import { h, clear, fmtDuration, pixelSteak } from "./ui.js";
import { createRng, randomSeed, sample, todayUTC, dailyNumber, dailySeed, daysBetween } from "./core/rng.js";
import { entriesFor, fmtMonth } from "./core/stats.js";
import { renderGsm8k } from "./bench/gsm8k.js";
import { renderArc } from "./bench/arc.js";
import { renderBbh } from "./bench/bbh.js";
import { renderSimpleQa } from "./bench/simpleqa.js";
import { renderHumanEval, warmPython } from "./bench/humaneval.js";
import { renderWriter } from "./bench/writer.js";
import { renderResults, renderChallenge, decodeRun, encodeRun, BENCH_ORDER, opponents, liveVersus, canReplay, dailyClock, scoreLine } from "./results.js";
import { sfx, isSoundOn, setSound, floatText } from "./fx.js";
import { ctxTicket, playCtx, bootCtx } from "./ctx.js";

const app = document.getElementById("app");

const RENDER = {
  gsm8k: renderGsm8k,
  bbh: renderBbh,
  simpleqa: renderSimpleQa,
  humaneval: renderHumanEval,
  ifeval: renderWriter,
  arc1: renderArc,
  arc2: renderArc,
};

const CORE = ["gsm8k", "bbh", "arc1"];
const TRACKS = {
  trivia: { bench: "simpleqa", icon: "QA", label: "Trivia", desc: "Brutally obscure facts. When the match is unclear you grade yourself, honestly. The models hallucinate here. So will you." },
  writer: { bench: "ifeval", icon: "IF", label: "Writing", desc: "Follow instructions to the letter. Allegedly your thing." },
  dev: { bench: "humaneval", icon: "PY", label: "Coding", desc: "Python in your browser. No Copilot. Raw dogging it." },
  hard: { bench: "arc2", icon: "A2", label: "Hard puzzles", desc: "The last human moat. Was." },
};
const MODES = {
  quick: { label: "Quick", tag: "Low reasoning effort", counts: { gsm8k: 4, bbh: 4, arc1: 1, simpleqa: 4, ifeval: 2, humaneval: 1, arc2: 1 } },
  full: { label: "Full", tag: "XHigh reasoning effort", counts: { gsm8k: 10, bbh: 10, arc1: 3, simpleqa: 8, ifeval: 4, humaneval: 3, arc2: 2 } },
  vs: { label: "Versus", tag: "Pick a fight", counts: { gsm8k: 4, bbh: 4, arc1: 1, simpleqa: 4, ifeval: 1, humaneval: 1, arc2: 1 } },
  daily: { label: "Daily", tag: "Today's special", counts: { gsm8k: 4, bbh: 4, arc1: 1, simpleqa: 3 }, fixed: ["gsm8k", "bbh", "simpleqa", "arc1"] },
};
// Rough minutes per item, for the time estimate on the mode cards.
const MINUTES = { gsm8k: 0.6, bbh: 0.6, simpleqa: 0.3, ifeval: 2.5, humaneval: 4, arc1: 2.5, arc2: 4 };

/* ---------- small persistent prefs & daily history (this device only) ---------- */

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  },
  set(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* storage unavailable: fine */ }
  },
  del(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  },
};
const HISTORY_KEY = "meatbench:daily";
const TRACKS_KEY = "meatbench:tracks";
const LAUNCH_VIDEO = "https://youtube.com/shorts/6a_UQ5EIcw0"; // plain link, nothing embedded
const THEME_KEY = "meatbench:theme";
const VS_KEY = "meatbench:vs";

function streakFrom(hist, today) {
  let n = 0;
  const d = new Date(`${today}T00:00:00Z`);
  while (hist[d.toISOString().slice(0, 10)]) { n++; d.setUTCDate(d.getUTCDate() - 1); }
  return n;
}

/** Longest run of consecutive days in the Daily history. */
function bestStreak(hist) {
  const days = Object.keys(hist).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  let best = 0, cur = 0;
  days.forEach((d, i) => { cur = i && daysBetween(days[i - 1], d) === 1 ? cur + 1 : 1; best = Math.max(best, cur); });
  return best;
}

/** The streak still alive today: counting from today if played, else from yesterday. */
function currentStreak(hist, today = todayUTC()) {
  if (hist[today]) return streakFrom(hist, today);
  const y = new Date(`${today}T00:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  return streakFrom(hist, y.toISOString().slice(0, 10));
}

/* ---------- data ---------- */

const cache = {};
function getJSON(path) {
  if (!cache[path]) {
    cache[path] = fetch(path).then((r) => {
      if (!r.ok) throw new Error(`${path}: ${r.status}`);
      return r.json();
    });
    cache[path].catch(() => delete cache[path]);
  }
  return cache[path];
}

const LOADERS = {
  gsm8k: async (n, rng) => sample(await getJSON("data/gsm8k/test.json"), n, rng),
  simpleqa: async (n, rng) => sample(await getJSON("data/simpleqa/test.json"), n, rng),
  humaneval: async (n, rng) => sample(await getJSON("data/humaneval/problems.json"), n, rng),
  ifeval: async (n, rng) => sample(await getJSON("data/ifeval/prompts.json"), n, rng),
  // BBH's published score is the mean of the 27 subtask accuracies, so pick a
  // subtask uniformly first, then an item within it.
  bbh: async (n, rng) => {
    const tasks = await getJSON("data/bbh/tasks.json");
    const names = Object.keys(tasks);
    const seen = new Set();
    const out = [];
    while (out.length < n) {
      const task = names[Math.floor(rng() * names.length)];
      const i = Math.floor(rng() * tasks[task].length);
      if (seen.has(`${task}:${i}`)) continue;
      seen.add(`${task}:${i}`);
      out.push({ task, ...tasks[task][i] });
    }
    return out;
  },
  arc1: (n, rng) => loadArc("arc", n, rng),
  arc2: (n, rng) => loadArc("arc2", n, rng),
};
async function loadArc(dir, n, rng) {
  const ids = sample(await getJSON(`data/${dir}/index.json`), n, rng).map((e) => e.id);
  return Promise.all(ids.map((id) => getJSON(`data/${dir}/tasks/${id}.json`)));
}

function benchesFor(mode, tracks, opp) {
  if (MODES[mode].fixed) return MODES[mode].fixed;
  if (opp) return BENCH_ORDER.filter((b) => opp.scores[b]);
  const chosen = [...CORE, ...tracks.map((t) => TRACKS[t].bench)];
  return BENCH_ORDER.filter((b) => chosen.includes(b));
}

function estimate(mode, tracks, opp) {
  const c = MODES[mode].counts;
  const mins = benchesFor(mode, tracks, opp).reduce((s, b) => s + (c[b] ?? 0) * MINUTES[b], 0);
  return `~${Math.max(1, Math.round(mins))} min`;
}

/**
 * The item list for a run. Same seed and same plan ([bench, count] in BENCH_ORDER), same items:
 * that's how a Daily is the same for everyone and how a friend replays your exact set.
 */
async function buildRun(seed, plan) {
  const rng = createRng(seed);
  const sections = [];
  for (const [bench, n] of plan) sections.push({ bench, items: await LOADERS[bench](n, rng) });
  return sections;
}
const planFor = (mode, tracks, opp) => benchesFor(mode, tracks, opp).map((b) => [b, MODES[mode].counts[b]]);
/** A finished run's plan: its categories and how many items each had. */
const planOf = (run) => BENCH_ORDER.filter((b) => run.r[b]?.length).map((b) => [b, run.r[b].length]);

/* ---------- screens ---------- */

let scores;

// The launch video's neural net, drawn over the meat.
const NET_SVG = `<svg viewBox="0 0 1000 500" preserveAspectRatio="xMidYMid slice">
<g stroke="#f6ecdc" stroke-width="1" fill="none"><polyline points="40,380 120,330 190,350 260,210 330,300 400,260 470,330 540,190 610,240 690,150 760,220 830,170 900,260 960,230"/><path d="M120,330 L260,210 M330,300 L540,190 M400,260 L610,240 M690,150 L900,260 M190,350 L470,330"/></g>
<g fill="#f6ecdc">${[[40, 380], [120, 330], [190, 350], [260, 210], [330, 300], [400, 260], [470, 330], [540, 190], [610, 240], [690, 150], [760, 220], [830, 170], [900, 260], [960, 230]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 3 : 4.5}"/>`).join("")}</g>
<g fill="#f6ecdc" font-family="Plex Mono, monospace" font-size="9"><text x="126" y="324">w=0.38</text><text x="266" y="204">w=-1.2</text><text x="546" y="184">w=0.03</text><text x="696" y="144">w=0.91</text><text x="906" y="254">w=0.47</text><text x="406" y="254">b=-0.6</text></g></svg>`;

/** The landing hero: a slab of (illustrated) meat, the question, HUMAN-1's model card, and a 56k modem downloading a steak. */
function meatHero(cta) {
  const wave = Array.from({ length: 401 }, (_, i) => `${i ? "L" : "M"}${i * 2} ${(23 + Math.sin(i * 0.55) * 14 * Math.sin(i * 0.0314 + 0.4)).toFixed(1)}`).join(" ");
  const termLines = ["> ATDT 430762*", "RING · ANSWER TONE 2100 Hz", "HANDSHAKE  HUMAN-1 <-> MEATBENCH"];
  const sticker = (big, small, top) => h("li", { class: "sticker" }, top ? h("span", { class: "sticker-top" }, top) : null, h("b", {}, big), small ? h("small", {}, small) : null);
  return h("section", { class: "meat-hero" },
    h("div", { class: "net", "aria-hidden": "true", html: NET_SVG }),
    h("div", { class: "meat-hero-inner" },
      h("div", { class: "hero-text" },
        h("p", { class: "hero-kicker" }, "Evals for biological language models"),
        h("h1", { class: "hero-title" }, "When did AI ",
          h("span", { class: "ransom", "aria-hidden": "true" }, ["P", "a", "S", "s"].map((c, i) => h("span", { class: `r${i + 1}` }, c))),
          h("span", { class: "sr-only" }, "pass"), " you?"),
        h("p", { class: "hero-lede" }, "Real items from the benchmarks AI labs brag about. Same questions, same grading, no tools. Find out which month you became obsolete."),
        cta,
        h("ul", { class: "stickers", "aria-label": "Human-1 model card" },
          sticker("86 billion neurons", "(give or take)", "HUMAN-1 · MODEL CARD"),
          sticker("Runs on 20 watts", "(plus snacks)"),
          sticker("Context window: ~7 items", "(on a good day)"),
          sticker("Trained on vibes")),
      ),
      h("div", { class: "terminal", "aria-hidden": "true" },
        h("div", { class: "term-bar" }, h("span", {}, "HUMAN-1 · DIAL-UP"), h("span", {}, "56K")),
        h("div", { class: "term-body" },
          termLines.map((l, i) => h("div", { class: "term-line", style: { "--i": i } }, l)),
          h("div", { class: "term-line", style: { "--i": 3 } }, "NEGOTIATING 33600 bps", h("span", { class: "term-cursor" }, "█"))),
        h("div", { class: "term-dl" },
          pixelSteak(),
          h("div", { class: "term-file" }, "meat.gif", h("span", { class: "term-meter" }, h("span", {})), "70% · 32.0 / 45.7 KB")),
        h("div", { class: "scope", html: `<svg viewBox="0 0 400 46" preserveAspectRatio="none"><path d="${wave}"/></svg>` }),
      ),
    ),
  );
}

/** Models you can fight: at least two categories on file, newest first. */
function fightable() {
  return [...opponents(scores).values()]
    .filter((m) => Object.keys(m.scores).length >= 2)
    .sort((a, b) => b.released.localeCompare(a.released) || a.name.localeCompare(b.name));
}

function versusPicker() {
  const list = fightable();
  const saved = store.get(VS_KEY, null);
  let opp = list.find((m) => m.name === saved) ?? list.find((m) => /Opus/.test(m.name)) ?? list[0];
  const select = h("select", { class: "vs-select", "aria-label": "Opponent" });
  const byYear = Map.groupBy ? Map.groupBy(list, (m) => m.released.slice(0, 4)) : list.reduce((g, m) => g.set(m.released.slice(0, 4), [...(g.get(m.released.slice(0, 4)) ?? []), m]), new Map());
  for (const [year, ms] of byYear) {
    select.append(h("optgroup", { label: year }, ms.map((m) => h("option", { value: m.name, selected: m === opp }, `${m.name} · ${m.org}`))));
  }
  const info = h("div", { class: "vs-info" });
  const go = h("button", { class: "btn primary", type: "button" });
  const draw = () => {
    clear(info).append(
      h("p", { class: "muted small" }, `${opp.org}, ${fmtMonth(opp.released)} · ${Object.keys(opp.scores).length} rounds · ${estimate("vs", [], opp)}`),
      h("ul", { class: "vs-stats" }, BENCH_ORDER.filter((b) => opp.scores[b]).map((b) =>
        h("li", {}, h("span", {}, scores.benchmarks[b].category), h("strong", { class: "mono" }, `${opp.scores[b].score}%`, opp.scores[b].estimate ? h("span", { class: "est" }, " est.") : null)))),
    );
    go.textContent = `Fight ${opp.name} →`;
  };
  select.addEventListener("change", () => { opp = list.find((m) => m.name === select.value); store.set(VS_KEY, opp.name); sfx.click(); draw(); });
  go.addEventListener("click", () => { sfx.click(); play("vs", [], opp); });
  draw();
  return h("div", { class: "vs-picker" }, select, info, go);
}

function landing() {
  history.replaceState(null, "", location.pathname);
  document.title = "Meatbench · When did AI pass you?";
  const today = todayUTC();
  const hist = store.get(HISTORY_KEY, {});
  const playedToday = hist[today];
  const dailyStreak = currentStreak(hist, today), best = bestStreak(hist);
  const dayLabel = new Date(`${today}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const streakNote = dailyStreak > 0 ? `🔥 ${dailyStreak}-day streak${best > dailyStreak ? ` (best ${best})` : ""}${playedToday ? "" : ". Keep it going"}. `
    : best > 0 ? `Best streak: ${best}. ` : "";
  let tracks = store.get(TRACKS_KEY, []).filter((t) => TRACKS[t]); // trivia is opt-in: it's brutal and partly self-graded

  const modes = h("div", { class: "modes" });
  const heroTime = h("span", { class: "hero-cta-time" });
  const drawModes = () => {
    heroTime.textContent = estimate("quick", tracks);
    clear(modes);
    for (const key of ["quick", "full", "daily"]) {
      const isDaily = key === "daily";
      const benches = benchesFor(key, tracks);
      const desc = isDaily && playedToday
        ? `${streakNote}Served. Tap to see your receipt.`
        : isDaily
          ? `${streakNote}Same questions for everyone today. Compare losses with friends.`
          : benches.map((b) => `${MODES[key].counts[b]} ${scores.benchmarks[b].category.toLowerCase()}`).join(" · ");
      modes.append(h("button", {
        class: "ticket" + (isDaily ? " daily" : ""),
        onclick: () => { sfx.click(); isDaily && playedToday ? showResults(playedToday) : play(key, tracks); },
      },
        h("span", { class: "ticket-tag" }, MODES[key].tag),
        h("span", { class: "ticket-title" }, isDaily ? `Daily #${dailyNumber(today)}` : MODES[key].label, isDaily && playedToday ? " ✓" : ""),
        h("span", { class: "ticket-time" }, isDaily ? `${dayLabel} · ${estimate(key, tracks)}` : estimate(key, tracks)),
        h("span", { class: "ticket-desc" }, desc, isDaily ? h("span", { class: "ticket-clock" }, dailyClock()) : null),
      ));
    }
    modes.append(ctxTicket(() => playCtx(app)));
  };

  const chips = h("div", { class: "chips", role: "group", "aria-label": "Extra categories" },
    Object.entries(TRACKS).map(([key, t]) => {
      const btn = h("button", {
        type: "button", class: "chip", "aria-pressed": String(tracks.includes(key)),
        onclick: () => {
          tracks = tracks.includes(key) ? tracks.filter((x) => x !== key) : [...tracks, key];
          btn.setAttribute("aria-pressed", String(tracks.includes(key)));
          store.set(TRACKS_KEY, tracks);
          sfx.click();
          drawModes();
        },
      }, h("span", { class: "chip-icon", "aria-hidden": "true" }, t.icon), h("span", {}, h("strong", {}, t.label), h("small", {}, t.desc)));
      return btn;
    }));

  drawModes();
  let picker;
  const cta = h("div", { class: "hero-cta-wrap" }, h("div", { class: "hero-cta" },
    h("button", { class: "btn primary big", onclick: () => { sfx.click(); play("quick", tracks); } }, "Start a Quick run →"),
    h("span", { class: "hero-cta-note" }, heroTime, " · or ",
      h("button", { class: "linklike", onclick: () => picker.scrollIntoView({ behavior: "smooth", block: "start" }) }, "pick your own sides ↓"))),
    h("a", { class: "hero-video", href: LAUNCH_VIDEO, target: "_blank", rel: "noopener noreferrer" }, "▶ Watch the 50-second launch video ↗"));
  clear(app).append(
    meatHero(cta),
    picker = h("section", { class: "picker" },
      h("h2", { class: "step" }, h("span", { class: "step-no" }, "1"), "Pick your sides"),
      h("p", { class: "muted small" }, "Math, Logic and Puzzles come with every order. Add more ways to lose:"),
      chips,
      h("h2", { class: "step" }, h("span", { class: "step-no" }, "2"), "Pick your compute budget"),
      modes,
      h("h2", { class: "step" }, h("span", { class: "step-no" }, "3"), "Or pick a fight"),
      h("p", { class: "muted small" }, "One model, every category it has a score in. Winner takes the screenshot."),
      versusPicker(),
      h("details", { class: "bench-details" },
        h("summary", {}, "What's on the menu?"),
        h("ul", { class: "bench-list" },
          BENCH_ORDER.map((b) => h("li", {}, h("strong", {}, `${scores.benchmarks[b].category}: `), `${scores.benchmarks[b].name}. ${scores.benchmarks[b].blurb}`)),
        ),
      ),
      h("p", { class: "muted small" }, "Nothing you answer leaves your browser. You are not the training data here. Picks and daily results stay on this device. ",
        Object.keys(hist).length || store.get("meatbench:ctx") ? h("button", { class: "linklike", onclick: () => { store.del(HISTORY_KEY); store.del(TRACKS_KEY); store.del(THEME_KEY); store.del(VS_KEY); store.del("meatbench:ctx"); landing(); } }, "Forget my data") : null),
    ),
  );
}

/* ---------- leaving mid-run ---------- */

let runActive = false;
let abortRun = () => {};
const LEAVE_MSG = "Leave the eval? Your answers so far will be lost.";
window.addEventListener("beforeunload", (e) => {
  if (!runActive) return;
  e.preventDefault();
  e.returnValue = ""; // browsers show their own generic text
});
/** In-app navigation guard: true if it's fine to leave. */
const confirmLeave = () => !runActive || window.confirm(LEAVE_MSG);

/* ---------- the run: rounds, ladder, combos ---------- */

const ROUND_QUIPS = [
  "They did this in under a second. Take your time.",
  "No tools, no browsing, no chain-of-thought tokens billed to anyone.",
  "Reminder: you run on sandwiches. They run on gigawatts.",
  "Accelerate.",
  "Your context window is about seven items. Use it wisely.",
  "The models got the same questions. They just got them faster.",
];

/** At most 8 rows for the intro: the current top score, the newest models, and a few older reference points. */
function ladderPreview(entries) {
  const bySota = [...entries].sort((a, b) => b.score - a.score || b.released.localeCompare(a.released));
  const newest = [...entries].sort((a, b) => b.released.localeCompare(a.released));
  const pick = new Set([bySota[0], ...newest.slice(0, 4)]);
  const older = newest.slice(4).filter((e) => !pick.has(e));
  const k = Math.min(older.length, 8 - pick.size);
  for (let j = 0; j < k; j++) pick.add(older[k === 1 ? 0 : Math.round((j * (older.length - 1)) / (k - 1))]);
  return [...pick].sort((a, b) => b.score - a.score);
}

function ladderHud(bench, opp) {
  const entries = [...entriesFor(scores, bench)].sort((a, b) => a.score - b.score);
  const isOpp = (e) => opp && e === opp.scores[bench];
  const track = h("div", { class: "ladder-track" },
    entries.map((e) => h("span", { class: `ladder-tick${isOpp(e) ? " opp" : ""}`, style: { left: `${e.score}%` }, title: `${e.model} · ${e.score}%` })),
  );
  const you = h("span", { class: "ladder-you", style: { left: "0%" } }, "YOU");
  track.append(you);
  const caption = h("p", { class: "ladder-caption" }, "Answer to get on the ladder.");
  const el = h("div", { class: "ladder" }, track, caption);
  let lastAbove = null;

  function update(values) {
    const p = (values.reduce((s, v) => s + v, 0) / values.length) * 100;
    you.style.left = `${p}%`;
    you.classList.add("on");
    const below = entries.filter((e) => e.score < p);
    const next = entries.find((e) => e.score >= p);
    caption.textContent = "";
    caption.append(
      h("strong", {}, `You ${Math.round(p)}%`),
      below.length ? ` · above ${below.at(-1).model}` : " · below every model on the list. Even the old ones.",
      next ? h("span", { class: "muted" }, ` · next: ${next.model} (${next.score}%)`) : h("span", { class: "win" }, " · above every model. Enjoy it while it lasts."),
    );
    if (lastAbove !== null && below.length > lastAbove) {
      sfx.levelUp();
      floatText(you, `passed ${below.at(-1).model}`, "up");
    } else if (lastAbove !== null && below.length < lastAbove) {
      sfx.levelDown();
      floatText(you, `${entries[below.length].model} mogged you`, "down");
    }
    lastAbove = below.length;
  }
  return { el, update, entries };
}

/**
 * One run. `duel` is someone else's finished run: you get their exact items (by date for a Daily,
 * by seed otherwise) and a head-to-head at the end.
 */
async function play(mode, tracks, opp = null, duel = null) {
  history.replaceState(null, "", location.pathname); // a reload mid-run shouldn't show the previous result
  clear(app).append(h("p", { class: "loading" }, "Sampling the eval set… (zero contamination, promise)"));
  if (duel) { opp = null; mode = duel.d === todayUTC() ? "daily" : "duel"; }
  const day = duel ? duel.d : mode === "daily" ? todayUTC() : undefined;
  const seed = day ? dailySeed(day) : duel ? duel.s : randomSeed();
  let sections;
  try {
    sections = await buildRun(seed, duel ? planOf(duel) : planFor(mode, tracks, opp));
  } catch (err) {
    clear(app).append(h("p", {}, "Couldn't load the questions. ", String(err.message)), h("button", { class: "btn", onclick: landing }, "Back"));
    return;
  }
  if (sections.some((s) => s.bench === "humaneval")) warmPython().catch(() => {});
  runActive = true;
  document.title = opp ? `vs ${opp.name} · Meatbench` : duel ? `Duel · Meatbench` : "Eval in progress · Meatbench";

  const total = sections.reduce((s, sec) => s + sec.items.length, 0);
  const r = {};
  let seconds = 0;
  let done = 0;
  let combo = 0, bestCombo = 0;

  let tick = null;
  let live = null; // the current round's ladder, so a verdict can move it straight away
  const comboEl = h("span", { class: "combo", "aria-live": "polite" });
  const onVerdict = ({ detail }) => {
    // provisional: a full right/wrong now; the item's exact score (partial credit) lands when you move on
    if (live && ["ok", "bad", "skip"].includes(detail.result)) live.ladder.update([...r[live.bench], detail.result === "ok" ? 1 : 0]);
    if (detail.result === "ok") {
      combo++;
      bestCombo = Math.max(bestCombo, combo);
      if (combo >= 2) {
        comboEl.textContent = `streak ×${combo}`;
        comboEl.classList.add("on");
        setTimeout(() => sfx.combo(combo), 160);
      }
    } else if (detail.result === "bad" || detail.result === "skip") {
      if (combo >= 3) floatText(comboEl, "streak lost", "down");
      combo = 0;
      comboEl.classList.remove("on");
      // once it has faded out, drop the old count too, so screen readers don't keep reading "streak ×8"
      setTimeout(() => { if (!comboEl.classList.contains("on")) comboEl.textContent = ""; }, 250);
    }
  };
  document.addEventListener("mb:verdict", onVerdict);
  abortRun = () => { runActive = false; clearInterval(tick); document.removeEventListener("mb:verdict", onVerdict); };

  const strip = h("div", { class: "strip", "aria-hidden": "true" },
    sections.map((sec) => h("div", { class: "strip-group" }, sec.items.map(() => h("span", { class: "seg" })))));
  const segs = [...strip.querySelectorAll(".seg")];
  const roundLabel = h("span", { class: "round-label" });
  const clock = h("span", { class: "clock muted" });
  const count = h("span", { class: "muted" });
  const quit = h("button", { class: "btn ghost small hud-quit", type: "button", title: "Leave this run", onclick: () => { if (!confirmLeave()) return; abortRun(); landing(); } }, "Quit");
  // Versus: the score so far, per finished category, scored exactly like the result screen
  const vsBoard = opp ? h("div", { class: "hud-vs", "aria-live": "polite" }) : null;
  const drawVs = () => {
    if (!vsBoard) return;
    const v = liveVersus(scores, r, opp);
    clear(vsBoard).append(
      h("strong", {}, `You ${v.w}–${v.l}${v.d ? `–${v.d}` : ""} ${opp.name}`),
      ...(v.cats.length ? v.cats.map((c) => h("span", { class: `vs-cat ${c.result}` }, `${c.meta.category} ${Math.round(c.you)}% vs ${c.them.score}%`))
        : [h("span", { class: "muted" }, "Most categories wins.")])); // spread: native append would print an array as text
  };
  const hud = h("div", { class: "hud" }, h("div", { class: "hud-top" }, roundLabel, h("span", { class: "hud-right" }, comboEl, clock, count, quit)), vsBoard, strip);
  const ladderSlot = h("div", { class: "ladder-slot" });
  const body = h("div", { class: "q-card" });
  clear(app).append(h("div", { class: "run" }, hud, ladderSlot, body));
  drawVs();

  const startClock = () => {
    const t0 = Date.now();
    clock.textContent = "0s";
    clearInterval(tick);
    tick = setInterval(() => {
      if (!clock.isConnected) return clearInterval(tick);
      clock.textContent = fmtDuration((Date.now() - t0) / 1000);
    }, 1000);
  };

  for (let s = 0; s < sections.length; s++) {
    const sec = sections[s];
    const meta = scores.benchmarks[sec.bench];
    const ladder = ladderHud(sec.bench, opp);
    r[sec.bench] = [];
    clearInterval(tick);
    clock.textContent = "";
    count.textContent = "";
    roundLabel.textContent = `Round ${s + 1} / ${sections.length}`;
    clear(ladderSlot);
    const shown = ladderPreview(ladder.entries);
    const sota = shown[0];

    await new Promise((resolve) => {
      sfx.whoosh();
      clear(body).append(
        h("div", { class: "round-intro" },
          h("p", { class: "kicker" }, `Round ${s + 1} of ${sections.length}`),
          h("h2", {}, meta.category),
          h("p", { class: "round-bench" }, `${meta.name} · ${sec.items.length} ${sec.items.length === 1 ? "item" : "items"}`),
          h("p", {}, meta.blurb),
          opp ? h("p", { class: "vs-callout" }, h("strong", {}, opp.name), ` scored ${opp.scores[sec.bench].score}% here${opp.scores[sec.bench].estimate ? " (our estimate)" : ""}. Beat it.`) : null,
          duel?.r[sec.bench] ? h("p", { class: "vs-callout" }, h("strong", {}, "Your challenger"), ` got ${scoreLine({ [sec.bench]: duel.r[sec.bench] })} on these exact items. Beat it.`) : null,
          h("div", { class: "round-ladder" },
            h("p", { class: "muted small" }, `Models that already took this test (${ladder.entries.length} on file):`),
            h("ol", {}, shown.map((e) =>
              h("li", { class: e === sota ? "sota" : "" },
                h("span", {}, e.model, e.estimate ? h("span", { class: "est" }, " est.") : null, e === sota ? h("span", { class: "sota-tag" }, "SOTA") : null),
                h("span", { class: "muted" }, `${e.score}% · ${fmtMonth(e.released)}`)))),
          ),
          h("p", { class: "round-quip muted small" }, ROUND_QUIPS[(s + sec.items.length) % ROUND_QUIPS.length]),
          h("button", { class: "btn primary big", onclick: () => go() }, "Begin eval →"),
        ),
      );
      const btn = body.querySelector("button.big");
      let left = 6, timer = null;
      const go = () => { clearInterval(timer); sfx.click(); resolve(); };
      if (s > 0) { // the first round waits for you; later ones start by themselves (the ladder stays in the HUD)
        btn.textContent = `Begin eval → ${left}`;
        timer = setInterval(() => {
          if (!runActive || !btn.isConnected) return clearInterval(timer);
          if (--left <= 0) go(); else btn.textContent = `Begin eval → ${left}`;
        }, 1000);
      }
      btn.focus();
    });
    ladderSlot.append(ladder.el);
    live = { ladder, bench: sec.bench };

    for (let i = 0; i < sec.items.length; i++) {
      roundLabel.textContent = `Round ${s + 1} · ${meta.category}`;
      count.textContent = `${i + 1}/${sec.items.length}`;
      segs[done].classList.add("current");
      startClock();
      const res = await new Promise((resolve) => RENDER[sec.bench](body, sec.items[i], resolve));
      const score = Math.round(res.score * 100) / 100;
      r[sec.bench].push(score);
      seconds += res.seconds;
      segs[done].classList.remove("current");
      segs[done].classList.add(score >= 1 ? "ok" : score <= 0 ? "bad" : "part");
      done++;
      ladder.update(r[sec.bench]);
      window.scrollTo({ top: 0 });
    }
    drawVs();
  }
  clearInterval(tick);
  document.removeEventListener("mb:verdict", onVerdict);
  runActive = false;

  // v4 adds the seed (s), so anyone can replay the exact items; a Daily replays by its date (d) instead.
  const run = { v: 4, m: mode, r, t: Math.round(seconds), c: bestCombo };
  if (day) run.d = day; else run.s = seed;
  if (opp) run.vs = opp.name;
  if (mode === "daily") {
    const hist = store.get(HISTORY_KEY, {});
    if (!hist[run.d]) hist[run.d] = { ...run }; // first attempt of the day counts
    store.set(HISTORY_KEY, hist);
  }
  if (duel) run.f = { r: duel.r };
  showResults(run, { animate: true });
}

/**
 * What to offer next for someone else's run: today's Daily, or their exact items as a duel.
 * If you already played the same Daily, compare straight away instead of replaying.
 */
function nextActions(other) {
  const today = todayUTC(), n = dailyNumber(today);
  const mine = store.get(HISTORY_KEY, {})[today];
  const items = BENCH_ORDER.reduce((s, b) => s + (other.r[b]?.length ?? 0), 0);
  const go = (fn) => () => { sfx.click(); fn(); };
  const out = [];
  if (other.d === today) {
    out.push(mine
      ? { label: `Compare with your Daily #${n} →`, onclick: go(() => showResults({ ...mine, f: { r: other.r } })) }
      : { label: `Play today's Daily #${n} →`, onclick: go(() => play("daily", [], null, other)) });
    return out;
  }
  if (other.d) out.push(mine ? { label: `Your Daily #${n} receipt →`, onclick: go(() => showResults(mine)) } : { label: `Play today's Daily #${n} →`, onclick: go(() => play("daily", [])) });
  if (canReplay(other)) out.push({ label: other.d ? `Play their Daily #${dailyNumber(other.d)} questions →` : `Play the same ${items} questions →`, onclick: go(() => play(other.m, [], null, other)) });
  return out;
}

function showResults(run, { shared = false, animate = false } = {}) {
  // history.state survives a reload but not a copied link, so a refresh of your own result isn't "shared".
  history.replaceState(shared ? null : { own: true }, "", `${location.pathname}#r=${encodeRun(run)}`);
  const hist = store.get(HISTORY_KEY, {});
  const { f, ...plain } = run; // a shared duel result: you'd duel the sharer, not their challenger
  renderResults(app, scores, run, {
    shared, animate, onRestart: landing,
    streak: shared ? 0 : currentStreak(hist), best: shared ? 0 : bestStreak(hist),
    cta: shared ? nextActions(plain) : [],
    onFight: (name) => { const opp = opponents(scores).get(name); if (opp) { store.set(VS_KEY, name); play("vs", [], opp); } },
  });
  window.scrollTo({ top: 0 });
}

/** A friend's "same questions, your turn" link. */
function showChallenge(run) {
  history.replaceState(null, "", `${location.pathname}#c=${encodeRun(run)}`);
  const today = todayUTC();
  const ago = run.d ? daysBetween(run.d, today) : 0;
  const note = run.d && ago > 0 ? `From Daily #${dailyNumber(run.d)}, ${ago === 1 ? "yesterday" : `${ago} days ago`}. Today's is #${dailyNumber(today)}.` : null;
  const acts = nextActions(run);
  // their old Daily's questions are the challenge, so lead with those
  if (run.d && ago > 0) acts.reverse();
  renderChallenge(app, scores, run, { actions: acts, note, onView: () => showResults(run, { shared: true }) });
}

/* ---------- boot ---------- */

function setupSoundToggle() {
  const btn = document.getElementById("sound");
  const draw = () => {
    btn.textContent = isSoundOn() ? "🔊" : "🔇";
    btn.setAttribute("aria-pressed", String(isSoundOn()));
    btn.title = isSoundOn() ? "Sound on (click to mute)" : "Sound off (click to unmute)";
  };
  btn.addEventListener("click", () => { setSound(!isSoundOn()); draw(); });
  draw();
}

const THEMES = ["auto", "light", "dark"];
function setupThemeToggle() {
  const btn = document.getElementById("theme");
  const icon = { auto: "◐", light: "☀", dark: "☾" };
  const draw = () => {
    const t = store.get(THEME_KEY, "auto");
    if (t === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    btn.textContent = icon[t];
    btn.title = `Theme: ${t} (click to change)`;
    btn.setAttribute("aria-label", `Theme: ${t}`);
  };
  btn.addEventListener("click", () => {
    const t = store.get(THEME_KEY, "auto");
    store.set(THEME_KEY, THEMES[(THEMES.indexOf(t) + 1) % THEMES.length]);
    sfx.click();
    draw();
  });
  draw();
}

async function boot() {
  setupThemeToggle();
  setupSoundToggle();
  try {
    scores = await getJSON("data/scores.json");
  } catch (err) {
    clear(app).append(h("p", {}, "Couldn't load model scores: ", String(err.message)));
    return;
  }
  const m = location.hash.match(/^#r=([\w-]+)/);
  const c = location.hash.match(/^#c=([\w-]+)/);
  const challenge = c && decodeRun(c[1]);
  const run = m && decodeRun(m[1]);
  if (challenge && canReplay(challenge)) showChallenge(challenge);
  else if (run) showResults(run, history.state?.own ? {} : { shared: true, animate: true });
  else if (!bootCtx(app, location.hash)) landing();
}

document.getElementById("home").addEventListener("click", (e) => {
  e.preventDefault();
  if (!confirmLeave()) return;
  abortRun();
  landing();
});
boot();
