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

/**
 * Geometric shapes: the models only ever got the SVG path as text, so the question shows it as text too
 * (one command per line, easier to read than the raw attribute). The drawing is the reveal after answering.
 */
const SVG_PATH = /^([\s\S]*?)<path d="([^"]*)"\s*\/>([\s\S]*)$/;
function pathQuestion(stem) {
  const m = stem.match(SVG_PATH);
  if (!m) return null;
  const [, before, d, after] = m;
  return {
    d,
    node: h("div", { class: "question" },
      h("p", { class: "svg-q" }, before.trim()),
      h("pre", { class: "svg-path", "aria-label": "SVG path commands" }, d.trim().replace(/\s+(?=[MLAHVCQZ])/gi, "\n")),
      h("p", { class: "svg-q" }, after.trim()),
      h("p", { class: "svg-note" }, "Text only, on purpose: the models never saw a picture either. Work it out from the coordinates.")),
  };
}
/** The path, actually drawn: shown after you answer. */
function drawPath(d) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
  svg.setAttribute("class", "svg-reveal"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "The path, drawn");
  path.setAttribute("d", d); path.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(path);
  requestAnimationFrame(() => { // fit the view to the shape once it is in the page
    const b = path.getBBox(), pad = Math.max(b.width, b.height) * 0.12 + 1;
    svg.setAttribute("viewBox", `${b.x - pad} ${b.y - pad} ${b.width + 2 * pad} ${b.height + 2 * pad}`);
  });
  return svg;
}

export function gradeBbh(task, given, target) {
  if (task === "dyck_languages") return norm(given).replace(/\s/g, "") === norm(target).replace(/\s/g, "");
  return norm(given) === norm(target);
}

/** Render one BIG-Bench Hard item {task, q, a}. Calls onDone({score, seconds, chars}). */
export function renderBbh(root, item, onDone) {
  const elapsed = stopwatch();
  const { stem, options, answerKey } = parseBbh(item.q, item.a);
  const svgQ = item.task === "geometric_shapes" ? pathQuestion(stem) : null;
  const feedback = h("div", { class: "feedback", "aria-live": "polite" });
  let done = false;
  let onKey = null;

  function finish(given, at) {
    if (done) return;
    done = true;
    clearTimeout(lockTimer);
    lockHint.textContent = ""; // judged: nothing left to lock in or undo
    if (onKey) document.removeEventListener("keydown", onKey);
    const seconds = at ?? elapsed(); // a lock-in pause doesn't count against you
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
      svgQ ? drawPath(svgQ.d) : "",
      // BBH quirk: every "ellipse" answer is drawn with equal radii (a circle), and "circle" is never the answer.
      svgQ && label?.label === "ellipse" ? h("p", { class: "svg-note" }, "Yes, it looks like a circle. BBH counts every round shape as an ellipse (a circle is one), and \"circle\" is never the right answer. The models were graded the same way.") : "",
      h("button", { class: "btn primary next", onclick: () => onDone({ score: ok ? 1 : 0, seconds, chars: (given ?? "").length }) }, "Next →"),
    );
    feedback.querySelector(".next").focus();
    announce(ok ? "ok" : given === null ? "skip" : "bad", feedback.querySelector(".verdict"));
  }

  // Picking an option locks it in after a short beat: pick another to switch, the same one again to lock now, Esc to undo.
  const LOCK_MS = 700;
  let lockTimer = null, pending = null;
  const lockHint = h("p", { class: "lock-hint muted small", "aria-live": "polite" });
  const markPending = () => root.querySelectorAll("button.opt").forEach((b) => b.classList.toggle("pending", b.dataset.key === pending));
  const choose = (key) => {
    if (done) return;
    clearTimeout(lockTimer);
    if (pending === key) return finish(key);
    pending = key;
    const at = elapsed();
    markPending();
    lockHint.textContent = "Locking in… tap another to switch, Esc to undo.";
    lockTimer = setTimeout(() => { if (root.isConnected) finish(key, at); }, LOCK_MS);
  };
  const unchoose = () => {
    if (done || pending === null) return;
    clearTimeout(lockTimer);
    pending = null;
    markPending();
    lockHint.textContent = "Undone. Take your time.";
  };

  let answerUi;
  if (options) {
    answerUi = h("div", { class: "options" },
      options.map((o, i) =>
        h("button", { class: "opt", type: "button", "data-key": o.key, onclick: () => choose(o.key) },
          h("kbd", {}, o.tag ?? String(i + 1)), h("span", {}, o.label))),
      lockHint,
      h("button", { class: "btn ghost skip", type: "button", onclick: () => finish(null) }, "Skip"),
    );
    onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input, textarea")) return;
      if (e.key === "Escape") { unchoose(); return; }
      const k = e.key.toUpperCase();
      const hit = options.find((o, i) => (o.tag && o.tag === k) || (!o.tag && String(i + 1) === k));
      if (hit) { e.preventDefault(); choose(hit.key); }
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
    svgQ ? svgQ.node : h("p", { class: "question prewrap" }, stem),
    answerUi,
    feedback,
  );
}
