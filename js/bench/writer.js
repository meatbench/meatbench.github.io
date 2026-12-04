import { h, clear, stopwatch } from "../ui.js";
import { checkAll } from "../core/ifeval.js";
import { announce } from "../fx.js";

/**
 * Render one IFEval prompt. Prompt-level strict accuracy: score 1 only if every
 * instruction passes. Like the models, you get no live checker, just one submission.
 * Calls onDone({score, seconds, chars}).
 */
export function renderWriter(root, item, onDone) {
  const elapsed = stopwatch();
  const editor = h("textarea", { class: "prose", rows: 12, spellcheck: "true", "aria-label": "Your response" });
  const submit = h("button", { class: "btn primary", type: "button" }, "Submit");
  const skip = h("button", { class: "btn ghost", type: "button" }, "Skip");
  const feedback = h("div", { class: "feedback", "aria-live": "polite" });
  let done = false;

  function finish(text) {
    if (done) return;
    done = true;
    const seconds = elapsed();
    editor.readOnly = true;
    submit.disabled = skip.disabled = true;
    const results = text === null ? [] : checkAll(text, item.ids, item.kwargs);
    const ok = text !== null && results.every((r) => r.ok);
    clear(feedback).append(
      h("p", { class: ok ? "verdict ok" : "verdict bad" }, ok ? "Every instruction followed ✓" : text === null ? "Skipped" : "Missed at least one ✗"),
      results.length ? h("ul", { class: "checklist" }, results.map((r) => h("li", { class: r.ok ? "ok" : "bad" }, r.ok ? "✓ " : "✗ ", r.label))) : null,
      h("button", { class: "btn primary next", onclick: () => onDone({ score: ok ? 1 : 0, seconds, chars: (text ?? "").length }) }, "Next →"),
    );
    feedback.querySelector(".next").focus();
    announce(ok ? "ok" : text === null ? "skip" : "bad", feedback.querySelector(".verdict"));
  }
  submit.addEventListener("click", () => { if (editor.value.trim()) finish(editor.value); });
  skip.addEventListener("click", () => finish(null));

  clear(root).append(
    h("p", { class: "question prewrap" }, item.prompt),
    h("p", { class: "muted small" }, "Follow every instruction to the letter. One submission, no live checker (the models didn't get one either)."),
    editor,
    h("div", { class: "answer-row" }, submit, skip),
    feedback,
  );
  editor.focus();
}
