import { h, clear, stopwatch } from "../ui.js";
import { gradeGsm8k, parseNumber } from "../core/grade.js";
import { announce } from "../fx.js";

/** Render one GSM8K item. Calls onDone({score, seconds, chars}). */
export function renderGsm8k(root, item, onDone) {
  const elapsed = stopwatch();
  const input = h("input", {
    class: "answer-input",
    type: "text",
    inputmode: "decimal",
    autocomplete: "off",
    placeholder: "Final number",
    "aria-label": "Your answer",
  });
  const hint = h("p", { class: "hint" });
  const submit = h("button", { class: "btn primary", type: "submit" }, "Submit");
  const skip = h("button", { class: "btn ghost", type: "button" }, "Skip");

  const form = h("form", { class: "answer-row" }, input, submit, skip);
  const feedback = h("div", { class: "feedback", "aria-live": "polite" });

  let done = false;
  function finish(given) {
    if (done) return;
    done = true;
    const seconds = elapsed();
    const ok = given !== null && gradeGsm8k(given, item.a);
    input.disabled = submit.disabled = skip.disabled = true;
    clear(feedback).append(
      h("p", { class: ok ? "verdict ok" : "verdict bad" }, ok ? "Correct ✓" : given === null ? "Skipped" : "Not quite ✗"),
      h("p", {}, "Answer: ", h("strong", {}, item.a)),
      h("details", {}, h("summary", {}, "Worked solution"), h("pre", { class: "solution" }, item.sol)),
      h("button", { class: "btn primary next", onclick: () => onDone({ score: ok ? 1 : 0, seconds, chars: (given ?? "").length }) }, "Next →"),
    );
    feedback.querySelector(".next").focus();
    announce(ok ? "ok" : given === null ? "skip" : "bad", feedback.querySelector(".verdict"));
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (parseNumber(input.value) === null) {
      hint.textContent = "Enter just a number, e.g. 18 or 2.5";
      return;
    }
    finish(input.value);
  });
  skip.addEventListener("click", () => finish(null));

  clear(root).append(h("p", { class: "question" }, item.q), form, hint, feedback);
  input.focus();
}
