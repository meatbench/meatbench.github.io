import { h, clear, stopwatch } from "../ui.js";
import { announce } from "../fx.js";

const pretty = (task) =>
  task.replace(/_two$/, "").replace(/_(three|five|seven)_objects$/, " ($1)").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Split a BBH prompt into its stem and answer options (if any). */
export function parseBbh(q, a) {
  let stem = q;
  let options = null;
  const m = q.match(/\n\s*Options:\s*\n([\s\S]*)$/);
  if (m) {
    stem = q.slice(0, m.index);
    options = m[1].split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
      const letter = line.match(/^\(([A-Z])\)\s*(.*)$/);
      if (letter) return { key: `(${letter[1]})`, tag: letter[1], label: letter[2] };
      const dash = line.match(/^-\s*(.*)$/);
      return dash ? { key: dash[1], label: dash[1] } : null;
    }).filter(Boolean);
    if (!options.length) options = null;
  }
  if (!options) {
    for (const pair of [["True", "False"], ["Yes", "No"], ["yes", "no"], ["valid", "invalid"]]) {
      if (pair.includes(a)) options = pair.map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1) }));
    }
  }
  // A few BBH targets are the option's text instead of its letter (label noise).
  let answerKey = a;
  if (options && !options.some((o) => o.key === a)) {
    const hit = options.find((o) => norm(o.label) === norm(a));
    if (hit) answerKey = hit.key;
    else { options = null; stem = q; }
  }
  return { stem: stem.trim(), options, answerKey };
}

const norm = (s) => String(s).trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");

export function gradeBbh(task, given, target) {
  if (task === "dyck_languages") return norm(given).replace(/\s/g, "") === norm(target).replace(/\s/g, "");
  return norm(given) === norm(target);
}

/** Render one BIG-Bench Hard item {task, q, a}. Calls onDone({score, seconds, chars}). */
export function renderBbh(root, item, onDone) {
  const elapsed = stopwatch();
  const { stem, options, answerKey } = parseBbh(item.q, item.a);
  const feedback = h("div", { class: "feedback", "aria-live": "polite" });
  let done = false;
  let onKey = null;

  function finish(given) {
    if (done) return;
    done = true;
    if (onKey) document.removeEventListener("keydown", onKey);
    const seconds = elapsed();
    const ok = given !== null && gradeBbh(item.task, given, answerKey);
    root.querySelectorAll("button.opt, .answer-row button, .answer-row input").forEach((b) => (b.disabled = true));
    root.querySelectorAll("button.opt").forEach((b) => {
      if (b.dataset.key === answerKey) b.classList.add("correct");
      else if (b.dataset.key === given) b.classList.add("wrong");
    });
    const label = options?.find((o) => o.key === answerKey);
    clear(feedback).append(
      h("p", { class: ok ? "verdict ok" : "verdict bad" }, ok ? "Correct ✓" : given === null ? "Skipped" : "Not quite ✗"),
      h("p", {}, "Answer: ", h("strong", {}, label && label.label !== answerKey ? `${answerKey} ${label.label}` : answerKey)),
      h("button", { class: "btn primary next", onclick: () => onDone({ score: ok ? 1 : 0, seconds, chars: (given ?? "").length }) }, "Next →"),
    );
    feedback.querySelector(".next").focus();
    announce(ok ? "ok" : given === null ? "skip" : "bad", feedback.querySelector(".verdict"));
  }

  let answerUi;
  if (options) {
    answerUi = h("div", { class: "options" },
      options.map((o, i) =>
        h("button", { class: "opt", type: "button", "data-key": o.key, onclick: () => finish(o.key) },
          h("kbd", {}, o.tag ?? String(i + 1)), h("span", {}, o.label))),
      h("button", { class: "btn ghost skip", type: "button", onclick: () => finish(null) }, "Skip"),
    );
    onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input, textarea")) return;
      const k = e.key.toUpperCase();
      const hit = options.find((o, i) => (o.tag && o.tag === k) || (!o.tag && String(i + 1) === k));
      if (hit) { e.preventDefault(); finish(hit.key); }
    };
    document.addEventListener("keydown", onKey);
  } else {
    const input = h("input", { class: "answer-input", type: "text", autocomplete: "off", spellcheck: "false", placeholder: "Your answer", "aria-label": "Your answer" });
    const form = h("form", { class: "answer-row" }, input,
      h("button", { class: "btn primary", type: "submit" }, "Submit"),
      h("button", { class: "btn ghost", type: "button", onclick: () => finish(null) }, "Skip"));
    form.addEventListener("submit", (e) => { e.preventDefault(); if (input.value.trim()) finish(input.value); });
    answerUi = form;
    queueMicrotask(() => input.focus());
  }

  clear(root).append(
    h("p", { class: "kicker subtle" }, pretty(item.task)),
    h("p", { class: "question prewrap" }, stem),
    answerUi,
    feedback,
  );
}
