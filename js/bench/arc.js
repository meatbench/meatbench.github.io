import { h, clear, stopwatch } from "../ui.js";
import { gridsEqual } from "../core/grade.js";
import { announce } from "../fx.js";

// The standard ARC palette (0-9).
export const ARC_COLORS = [
  "#000000", "#0074D9", "#FF4136", "#2ECC40", "#FFDC00",
  "#AAAAAA", "#F012BE", "#FF851B", "#7FDBFF", "#870C25",
];
const ATTEMPTS = 2;

const copyGrid = (g) => g.map((row) => row.slice());
const blank = (rows, cols) => Array.from({ length: rows }, () => Array(cols).fill(0));
const clampSide = (n) => Math.max(1, Math.min(30, n | 0));

function cellSize(grid, maxPx, min = 4, max = 24) {
  const side = Math.max(grid.length, grid[0]?.length ?? 1);
  return Math.max(min, Math.min(max, Math.floor(maxPx / side)));
}

/** "rows × cols", in the same order as the Rows / Cols inputs, so nobody has to count cells. */
const sizeText = (g) => `${g.length} × ${g[0]?.length ?? 0}`;
const sizeTitle = (g) => `${g.length} rows, ${g[0]?.length ?? 0} columns`;

/** Read-only grid, with its size under it. */
export function gridView(grid, maxPx = 150, label) {
  const size = cellSize(grid, maxPx);
  const el = h("div", {
    class: "arc-grid",
    role: "img",
    "aria-label": label ?? `${grid.length} by ${grid[0]?.length ?? 0} grid`,
    style: { gridTemplateColumns: `repeat(${grid[0]?.length ?? 1}, ${size}px)`, "--cell": `${size}px` },
  });
  for (const row of grid) for (const v of row) el.append(h("div", { class: "cell", style: { background: ARC_COLORS[v] } }));
  return h("figure", { class: "arc-fig" }, el, h("figcaption", { class: "grid-size", title: sizeTitle(grid), "aria-hidden": "true" }, sizeText(grid)));
}

/** Render one ARC task. Calls onDone({score, seconds}). */
export function renderArc(root, task, onDone) {
  const elapsed = stopwatch();
  const tests = task.test;
  let t = 0;
  let correct = 0;

  const examples = h(
    "div",
    { class: "arc-examples" },
    task.train.map((pair, i) =>
      h("div", { class: "arc-pair" },
        h("span", { class: "pair-label" }, `Example ${i + 1}`),
        h("div", { class: "pair-grids" }, gridView(pair.input), h("span", { class: "arrow", "aria-hidden": "true" }, "→"), gridView(pair.output)),
      ),
    ),
  );
  // on phones the examples are a sideways strip (see .arc-examples), so say there's more to swipe to
  const swipeHint = task.train.length > 1 ? h("p", { class: "swipe-hint muted small" }, `${task.train.length} examples · swipe for more →`) : "";
  const testArea = h("div", { class: "arc-test" });
  clear(root).append(
    h("p", { class: "question" }, "Work out the rule from the examples, then paint the output for the test input."),
    swipeHint,
    examples,
    testArea,
  );
  showTest();

  function showTest() {
    const test = tests[t];
    let attempts = ATTEMPTS;
    let out = blank(3, 3);
    let color = 1;
    let tool = "paint";

    const rowsIn = h("input", { type: "number", min: 1, max: 30, value: 3, class: "dim", "aria-label": "Rows" });
    const colsIn = h("input", { type: "number", min: 1, max: 30, value: 3, class: "dim", "aria-label": "Columns" });
    const editor = h("div", { class: "arc-grid editor", style: { touchAction: "none" } });
    const editorSize = h("span", { class: "grid-size", "aria-hidden": "true" });
    const status = h("p", { class: "hint", "aria-live": "polite" });

    const undoStack = [];
    const pushUndo = () => {
      undoStack.push(copyGrid(out));
      if (undoStack.length > 60) undoStack.shift();
    };
    const undo = () => {
      const prev = undoStack.pop();
      if (!prev) return;
      out = prev;
      rowsIn.value = out.length;
      colsIn.value = out[0].length;
      draw();
    };

    const selectColor = (i) => {
      color = i;
      palette.querySelectorAll(".swatch").forEach((s, j) => {
        s.classList.toggle("on", j === i);
        s.setAttribute("aria-checked", String(j === i));
      });
    };
    const palette = h("div", { class: "palette", role: "radiogroup", "aria-label": "Colour (keys 0-9)" },
      ARC_COLORS.map((c, i) =>
        h("button", {
          type: "button", class: "swatch" + (i === color ? " on" : ""), style: { background: c },
          role: "radio", "aria-checked": String(i === color), "aria-label": `Colour ${i}`, title: `Key ${i}`,
          onclick: () => selectColor(i),
        }, h("span", { class: "swatch-key" }, String(i))),
      ),
    );
    const selectTool = (name) => {
      tool = name;
      tools.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === name));
    };
    const toolBtn = (name, label, key) =>
      h("button", { type: "button", class: "btn small" + (tool === name ? " on" : ""), "data-tool": name, title: `Key ${key}`, onclick: () => selectTool(name) }, label);
    const tools = h("div", { class: "tools" },
      toolBtn("paint", "Paint (P)", "P"), toolBtn("erase", "Erase (E)", "E"), toolBtn("fill", "Fill (F)", "F"),
      h("button", { type: "button", class: "btn small", title: "Ctrl+Z", onclick: undo }, "Undo"));

    const onKey = (e) => {
      if (e.target.closest?.("input, textarea")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) selectColor(Number(e.key));
      else if (e.key.toLowerCase() === "p") selectTool("paint");
      else if (e.key.toLowerCase() === "f") selectTool("fill");
      else if (e.key.toLowerCase() === "e") selectTool("erase");
    };
    document.addEventListener("keydown", onKey);

    function setOut(g) {
      pushUndo();
      out = g;
      rowsIn.value = out.length;
      colsIn.value = out[0].length;
      draw();
    }
    function draw() {
      const size = cellSize(out, 320, 10, 28);
      editor.style.gridTemplateColumns = `repeat(${out[0].length}, ${size}px)`;
      editor.style.setProperty("--cell", `${size}px`);
      editorSize.textContent = sizeText(out);
      editorSize.title = sizeTitle(out);
      clear(editor);
      out.forEach((row, r) => row.forEach((v, c) =>
        editor.append(h("div", { class: "cell", "data-r": r, "data-c": c, style: { background: ARC_COLORS[v] } }))));
    }
    // Eraser = reset to 0, the ARC background colour.
    function paintAt(r, c, v = color) {
      if (out[r][c] === v) return;
      out[r][c] = v;
      const cell = editor.children[r * out[0].length + c];
      if (cell) cell.style.background = ARC_COLORS[v];
    }
    function fillAt(r, c) {
      const from = out[r][c];
      if (from === color) return;
      pushUndo();
      const stack = [[r, c]];
      while (stack.length) {
        const [y, x] = stack.pop();
        if (y < 0 || x < 0 || y >= out.length || x >= out[0].length || out[y][x] !== from) continue;
        out[y][x] = color;
        stack.push([y + 1, x], [y - 1, x], [y, x + 1], [y, x - 1]);
      }
      draw();
    }
    const cellFrom = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      return el && el.parentElement === editor && el.dataset.r !== undefined ? [Number(el.dataset.r), Number(el.dataset.c)] : null;
    };
    let painting = null; // colour being painted during a drag, or null
    editor.addEventListener("contextmenu", (e) => e.preventDefault());
    editor.addEventListener("pointerdown", (e) => {
      const rc = cellFrom(e);
      if (!rc) return;
      e.preventDefault();
      const erase = tool === "erase" || e.button === 2; // right-drag erases with any tool
      if (tool === "fill" && !erase) return fillAt(...rc);
      pushUndo();
      painting = erase ? 0 : color;
      editor.setPointerCapture(e.pointerId);
      paintAt(...rc, painting);
    });
    editor.addEventListener("pointermove", (e) => {
      if (painting === null) return;
      const rc = cellFrom(e);
      if (rc) paintAt(...rc, painting);
    });
    const stop = () => (painting = null);
    editor.addEventListener("pointerup", stop);
    editor.addEventListener("pointercancel", stop);

    const resize = () => {
      const rows = clampSide(Number(rowsIn.value)), cols = clampSide(Number(colsIn.value));
      setOut(Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => out[r]?.[c] ?? 0)));
    };
    rowsIn.addEventListener("change", resize);
    colsIn.addEventListener("change", resize);

    const submit = h("button", { type: "button", class: "btn primary" }, "Submit grid");
    const skip = h("button", { type: "button", class: "btn ghost" }, "Give up");

    const controls = h("div", { class: "arc-controls" },
      h("div", { class: "dims" }, h("label", {}, "Rows ", rowsIn), h("label", {}, "Cols ", colsIn)),
      h("div", { class: "tools" },
        h("button", { type: "button", class: "btn small", onclick: () => setOut(copyGrid(test.input)) }, "Copy input"),
        h("button", { type: "button", class: "btn small", onclick: () => setOut(blank(out.length, out[0].length)) }, "Clear"),
      ),
      tools,
      palette,
    );

    const reveal = h("div", { class: "reveal" });
    const finishTest = (ok) => {
      document.removeEventListener("keydown", onKey);
      if (ok) correct++;
      submit.disabled = skip.disabled = true;
      controls.classList.add("locked");
      const last = t === tests.length - 1;
      reveal.append(
        ok ? "" : h("div", { class: "pair-grids" }, h("span", { class: "pair-label" }, "Correct output:"), gridView(test.output, 200)), // "" not null: native append prints null as text
        h("button", {
          class: "btn primary next",
          onclick: () => {
            if (last) onDone({ score: correct / tests.length, seconds: elapsed() });
            else { t++; showTest(); }
          },
        }, last ? "Next →" : "Next test grid →"),
      );
      reveal.querySelector(".next").focus();
    };

    submit.addEventListener("click", () => {
      if (gridsEqual(out, test.output)) {
        status.className = "verdict ok";
        status.textContent = "Correct ✓";
        finishTest(true);
        return announce("ok", status);
      }
      attempts--;
      status.className = "verdict bad";
      if (attempts > 0) {
        status.textContent = `Not quite. ${attempts} attempt left.`;
        announce("try", editor);
      } else {
        status.textContent = "Out of attempts ✗";
        finishTest(false);
        announce("bad", status);
      }
    });
    skip.addEventListener("click", () => {
      status.className = "verdict bad";
      status.textContent = "Skipped";
      finishTest(false);
      announce("skip", status);
    });

    clear(testArea).append(
      h("h3", {}, tests.length > 1 ? `Test ${t + 1} of ${tests.length}` : "Test",
        h("span", { class: "muted small keys-hint" }, " · keys: 0–9 colour, P paint, E erase (or right-drag), F fill, Ctrl+Z undo")),
      h("div", { class: "arc-work" },
        h("div", { class: "arc-col" }, h("span", { class: "pair-label" }, "Input"), gridView(test.input, 320)),
        h("div", { class: "arc-col" }, h("span", { class: "pair-label" }, "Your output"), editor, editorSize),
      ),
      controls,
      h("div", { class: "answer-row" }, submit, skip),
      status,
      reveal,
    );
    draw();
  }
}
