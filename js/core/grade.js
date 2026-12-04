// Graders. They mirror each benchmark's official metric.

/**
 * GSM8K: exact match on the final number.
 * Accepts "1,234", "$18", "18.00", " 18 ", "-3".
 */
export function parseNumber(input) {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().replace(/[,$€£\s]/g, "").replace(/\.$/, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

export function gradeGsm8k(input, answer) {
  const got = parseNumber(input);
  const want = Number(answer);
  if (got === null || Number.isNaN(want)) return false;
  return Math.abs(got - want) < 1e-9;
}

/** ARC: exact cell-by-cell grid equality (dimensions included). */
export function gridsEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let r = 0; r < a.length; r++) {
    if (a[r].length !== b[r].length) return false;
    for (let c = 0; c < a[r].length; c++) if (a[r][c] !== b[r][c]) return false;
  }
  return true;
}
