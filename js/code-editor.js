import { h } from "./ui.js";

/* Tiny Python highlighter: a <pre> with coloured spans sits under a transparent
   <textarea>, so typing, selection and undo stay native. No dependencies. */

const KEYWORDS = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case".split(" "));
const BUILTINS = new Set("abs all any bin bool chr dict divmod enumerate filter float format frozenset getattr hasattr hash hex int isinstance issubclass iter len list map max min next object oct open ord pow print range repr reversed round set slice sorted str sum super tuple type zip self".split(" "));
const TOKEN = /("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|[rbfRBF]{0,2}"(?:\\.|[^"\\\n])*"?|[rbfRBF]{0,2}'(?:\\.|[^'\\\n])*'?)|(#[^\n]*)|(\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|(@\w+)|([A-Za-z_]\w*)/g;

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

export function highlightPython(src) {
  let out = "";
  let last = 0;
  let prevWord = "";
  for (const m of src.matchAll(TOKEN)) {
    out += esc(src.slice(last, m.index));
    last = m.index + m[0].length;
    const [tok, str, comment, num, deco, word] = m;
    let cls = null;
    if (str) cls = str.startsWith('"""') || str.startsWith("'''") ? "tk-doc" : "tk-str";
    else if (comment) cls = "tk-com";
    else if (num) cls = "tk-num";
    else if (deco) cls = "tk-kw";
    else if (word) {
      if (prevWord === "def" || prevWord === "class") cls = "tk-fn";
      else if (KEYWORDS.has(word)) cls = "tk-kw";
      else if (BUILTINS.has(word)) cls = "tk-bi";
      prevWord = word;
    }
    out += cls ? `<span class="${cls}">${esc(tok)}</span>` : esc(tok);
  }
  return out + esc(src.slice(last));
}

/** Read-only highlighted block. */
export function codeView(src, cls = "") {
  const pre = h("pre", { class: `code-view ${cls}` });
  pre.innerHTML = highlightPython(src);
  return pre;
}

/** Editable, highlighted Python editor. Returns { el, textarea }. */
export function codeEditor({ value = "", rows = 16, label = "Python code" } = {}) {
  const hl = h("pre", { class: "code-hl", "aria-hidden": "true" });
  const ta = h("textarea", {
    class: "code-input", spellcheck: "false", autocapitalize: "off", autocomplete: "off", autocorrect: "off",
    wrap: "off", rows, "aria-label": label,
  });
  ta.value = value;
  const paint = () => {
    // trailing newline needs a character or the last empty line has no height
    hl.innerHTML = highlightPython(ta.value) + (ta.value.endsWith("\n") ? " " : "");
    hl.scrollTop = ta.scrollTop;
    hl.scrollLeft = ta.scrollLeft;
  };
  ta.addEventListener("input", paint);
  ta.addEventListener("scroll", () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; });

  ta.addEventListener("keydown", (e) => {
    const { selectionStart: s, selectionEnd: t, value: v } = ta;
    let insert = null;
    if (e.key === "Tab" && !e.shiftKey) insert = "    ";
    else if (e.key === "Enter") {
      // keep indentation, and indent after a colon
      const line = v.slice(v.lastIndexOf("\n", s - 1) + 1, s);
      let indent = line.match(/^[ \t]*/)[0];
      if (/:\s*$/.test(line)) indent += "    ";
      insert = "\n" + indent;
    }
    if (insert === null) return;
    e.preventDefault();
    // execCommand keeps the browser's undo stack intact; fall back if unsupported
    if (!document.execCommand?.("insertText", false, insert)) {
      ta.value = v.slice(0, s) + insert + v.slice(t);
      ta.selectionStart = ta.selectionEnd = s + insert.length;
      paint();
    }
  });

  const el = h("div", { class: "code-editor" }, hl, ta);
  paint();
  return { el, textarea: ta };
}
