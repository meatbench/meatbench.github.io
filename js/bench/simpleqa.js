import { h, clear, stopwatch } from "../ui.js";
import { announce } from "../fx.js";

const norm = (s) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}.]+/gu, " ").replace(/\.(?!\d)/g, " ").replace(/\b(the|a|an)\b/g, " ").replace(/\s+/g, " ").trim();

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
/** All numbers mentioned in a string ("1,200", "3.5", "three"). */
function numbersIn(s) {
  const out = [...s.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  for (const w of s.toLowerCase().split(/[^a-z]+/)) { const i = WORDS.indexOf(w); if (i >= 0) out.push(i); }
  return out;
}

/**
 * Auto-grade where it's unambiguous, so you only self-grade fuzzy cases.
 * Returns 1 (correct), 0 (wrong) or null (can't tell; ask the player).
 */
export function autoGrade(given, official) {
  const g = norm(given), o = norm(official);
  if (!g) return 0;
  if (g === o) return 1;
  // Number answers ("3", "120,000", "1999"): compare the number itself.
  if (/^-?[\d.,]+$/.test(official.trim())) {
    const want = numbersIn(official)[0];
    const got = [...new Set(numbersIn(given))];
    if (got.length === 1) return got[0] === want ? 1 : 0;
    if (got.length === 0) return 0;
    return null; // several numbers mentioned: let the human decide
  }
  // The official answer appears word-for-word inside a short reply ("It was Paris" vs "Paris").
  const gw = g.split(" "), ow = o.split(" ");
  if (ow.length && gw.length <= ow.length + 4 && ` ${g} `.includes(` ${o} `)) return 1;
  return null;
}

/**
 * Render one SimpleQA item. The official grader is a model, so humans grade themselves:
 * answer first, then compare with the official answer. Exact matches are auto-accepted.
 * Calls onDone({score, seconds, chars}).
 */
export function renderSimpleQa(root, item, onDone) {
  const elapsed = stopwatch();
  const input = h("input", { class: "answer-input", type: "text", autocomplete: "off", placeholder: "Your answer", "aria-label": "Your answer" });
  const form = h("form", { class: "answer-row" }, input,
    h("button", { class: "btn primary", type: "submit" }, "Answer"),
    h("button", { class: "btn ghost", type: "button", onclick: () => reveal(null) }, "No idea"));
  const feedback = h("div", { class: "feedback", "aria-live": "polite" });
  let seconds = 0;

  function reveal(given) {
    seconds = elapsed();
    form.querySelectorAll("input, button").forEach((b) => (b.disabled = true));
    const finish = (score) => onDone({ score, seconds, chars: (given ?? "").length });
    const auto = given === null ? 0 : autoGrade(given, item.a);

    if (auto !== null) {
      const label = given === null ? "Not attempted" : auto ? "Correct ✓" : "Wrong ✗";
      clear(feedback).append(
        h("p", { class: auto ? "verdict ok" : "verdict bad" }, label),
        h("p", {}, "Official answer: ", h("strong", {}, item.a)),
        h("button", { class: "btn primary next", onclick: () => finish(auto) }, "Next →"),
      );
      feedback.querySelector(".next").focus();
      announce(given === null ? "skip" : auto ? "ok" : "bad", feedback.querySelector(".verdict"));
      return;
    }
    const selfGrade = (score, btn) => {
      feedback.querySelectorAll("button").forEach((b) => (b.disabled = true));
      announce(score ? "ok" : "bad", btn);
      setTimeout(() => finish(score), 450);
    };
    clear(feedback).append(
      h("p", {}, "Official answer: ", h("strong", {}, item.a)),
      h("p", { class: "muted" }, "Close enough to call? Be honest, the models were graded strictly."),
      h("div", { class: "answer-row" },
        h("button", { class: "btn primary", onclick: (e) => selfGrade(1, e.currentTarget) }, "✓ I got it"),
        h("button", { class: "btn", onclick: (e) => selfGrade(0, e.currentTarget) }, "✗ I was wrong"),
      ),
    );
    feedback.querySelector("button").focus();
  }

  form.addEventListener("submit", (e) => { e.preventDefault(); if (input.value.trim()) reveal(input.value); });

  clear(root).append(
    item.topic ? h("p", { class: "kicker subtle" }, item.topic) : null,
    h("p", { class: "question" }, item.q),
    form,
    feedback,
  );
  input.focus();
}
