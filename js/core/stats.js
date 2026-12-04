// Scoring: put a human on the AI timeline using published model scores.

/**
 * Wilson 95% interval for a proportion. `successes` may be fractional
 * (ARC tasks with several test grids score partial credit).
 * Returns percentages.
 */
export function wilson(successes, n, z = 1.96) {
  if (n <= 0) return { p: 0, lo: 0, hi: 100 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    p: p * 100,
    lo: Math.max(0, center - half) * 100,
    hi: Math.min(1, center + half) * 100,
  };
}

export const parseDate = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export const fmtMonth = (s) =>
  parseDate(s).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** Entries for one benchmark, sorted by release date. */
export function entriesFor(scoresData, bench) {
  return scoresData.scores
    .filter((e) => e.benchmark === bench)
    .sort((a, b) => a.released.localeCompare(b.released) || b.score - a.score);
}

/** Frontier: each entry that set a new best score at its release date. */
export function frontier(entries) {
  const out = [];
  let best = -Infinity;
  for (const e of entries) {
    if (e.score > best) {
      best = e.score;
      out.push(e);
    }
  }
  return out;
}

/** First frontier entry strictly above `pct`, or null if none ("not yet"). */
export function passedBy(front, pct) {
  return front.find((e) => e.score > pct) ?? null;
}

/**
 * Everything the results screen needs for one benchmark.
 * @param values per-item scores in [0, 1]
 */
export function placement(scoresData, bench, values) {
  const n = values.length;
  const k = values.reduce((s, v) => s + v, 0);
  const ci = wilson(k, n);
  const entries = entriesFor(scoresData, bench);
  const front = frontier(entries);

  const passed = passedBy(front, ci.p);
  // Higher true skill => passed later. So the interval's high end gives the late date.
  const passedEarly = passedBy(front, ci.lo);
  const passedLate = passedBy(front, ci.hi);
  const beforeAll = passed !== null && passed === front[0];

  const sorted = [...entries].sort((a, b) => a.score - b.score);
  const below = [...sorted].reverse().find((e) => e.score <= ci.p) ?? null;
  const above = sorted.find((e) => e.score > ci.p) ?? null;
  const inBand = entries.filter((e) => e.score >= ci.lo && e.score <= ci.hi);

  return { bench, n, k, ci, entries, front, passed, passedEarly, passedLate, beforeAll, below, above, inBand };
}

/** Human-readable "AI passed you" line. */
export function passedText(pl) {
  if (!pl.passed) return "not yet 🏆";
  if (pl.beforeAll) return `by ${fmtMonth(pl.passed.released)} at the latest`;
  return fmtMonth(pl.passed.released);
}

export function passedRangeText(pl) {
  const a = pl.passedEarly ? fmtMonth(pl.passedEarly.released) : "not yet";
  const b = pl.passedLate ? fmtMonth(pl.passedLate.released) : "not yet";
  return a === b ? a : `${a} – ${b}`;
}
