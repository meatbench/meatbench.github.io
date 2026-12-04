import { h, clear, stopwatch } from "../ui.js";
import { announce } from "../fx.js";
import { codeEditor, codeView } from "../code-editor.js";

const TIMEOUT_MS = 10000;

/* ---------- Python worker (shared, restarted after a timeout) ---------- */

let worker = null;
let readyPromise = null;
let seq = 0;
const pending = new Map();

function startWorker() {
  worker = new Worker(new URL("./pyworker.js", import.meta.url), { type: "module" });
  readyPromise = new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if ("ready" in data) return data.ready ? resolve() : reject(new Error(data.error));
      const p = pending.get(data.id);
      if (p) { pending.delete(data.id); p(data); }
    };
    worker.onerror = (e) => reject(new Error(e.message || "worker error"));
  });
  return readyPromise;
}

/** Start loading Python in the background (call early, e.g. when a run includes coding). */
export function warmPython() {
  if (!worker) startWorker();
  return readyPromise;
}

async function runPython(msg) {
  warmPython();
  await readyPromise;
  const id = ++seq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      worker.terminate();
      worker = null;
      resolve({ ok: false, error: `Timed out after ${TIMEOUT_MS / 1000}s (infinite loop?)` });
    }, TIMEOUT_MS);
    pending.set(id, (res) => { clearTimeout(timer); resolve(res); });
    worker.postMessage({ id, ...msg });
  });
}

/* ---------- UI ---------- */

/** Render one HumanEval problem. Calls onDone({score, seconds, chars}). */
export function renderHumanEval(root, item, onDone) {
  const elapsed = stopwatch();
  const { el: editorEl, textarea: editor } = codeEditor({
    value: item.prompt + "    ",
    rows: Math.min(28, item.prompt.split("\n").length + 10),
    label: "Your Python code",
  });

  const status = h("pre", { class: "py-status", "aria-live": "polite" }, "Loading Python…");
  const check = h("button", { class: "btn", type: "button", disabled: true }, "Check syntax");
  const submit = h("button", { class: "btn primary", type: "button", disabled: true }, "Submit (runs hidden tests)");
  const skip = h("button", { class: "btn ghost", type: "button" }, "Skip");
  const feedback = h("div", { class: "feedback" });
  let done = false;

  warmPython().then(
    () => { status.textContent = "Python ready. Tab indents. One submission, same as the models (pass@1)."; check.disabled = submit.disabled = false; },
    (err) => { status.textContent = `Python failed to load: ${err.message}`; },
  );

  check.addEventListener("click", async () => {
    status.textContent = "Checking…";
    const res = await runPython({ kind: "check", code: editor.value });
    status.textContent = res.ok ? "Syntax OK ✓" : res.error;
  });

  async function finish(code) {
    if (done) return;
    done = true;
    const seconds = elapsed();
    editor.readOnly = true;
    check.disabled = submit.disabled = skip.disabled = true;
    let ok = false;
    if (code !== null) {
      status.textContent = "Running hidden tests…";
      const res = await runPython({ kind: "test", code, test: item.test, entry: item.entry });
      ok = res.ok;
      status.textContent = ok ? "All tests passed." : res.error;
    }
    clear(feedback).append(
      h("p", { class: ok ? "verdict ok" : "verdict bad" }, ok ? "Passed ✓" : code === null ? "Skipped" : "Failed ✗"),
      h("details", {}, h("summary", {}, "Reference solution"), codeView(item.prompt + item.sol, "solution")),
      h("button", { class: "btn primary next", onclick: () => onDone({ score: ok ? 1 : 0, seconds, chars: code ? code.length - item.prompt.length : 0 }) }, "Next →"),
    );
    feedback.querySelector(".next").focus();
    announce(ok ? "ok" : code === null ? "skip" : "bad", feedback.querySelector(".verdict"));
  }
  submit.addEventListener("click", () => finish(editor.value));
  skip.addEventListener("click", () => finish(null));

  clear(root).append(
    h("p", { class: "kicker subtle" }, item.id),
    h("p", { class: "question" }, "Finish the function so it does what the docstring says. No Copilot, no autocomplete, no Stack Overflow. Just you."),
    editorEl,
    h("div", { class: "answer-row" }, check, submit, skip),
    status,
    feedback,
  );
  editor.focus();
  editor.selectionStart = editor.selectionEnd = editor.value.length;
}
