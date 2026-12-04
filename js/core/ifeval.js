// IFEval instruction checkers, ported from google-research/instruction_following_eval
// (instructions.py, Apache-2.0). Strict mode only (no response transformations).
// Known approximations: sentence splitting is regex-based (the original uses a custom
// splitter), word tokens for capital-word counting are \p{L}\p{N} runs (original: NLTK),
// and the English-language check on change_case instructions is skipped.

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cmp = (relation, n, target) => (relation === "less than" ? n < target : n >= target);

/** nltk RegexpTokenizer(r"\w+") */
export const countWords = (t) => (t.match(/\w+/g) ?? []).length;
export const countSentences = (t) => t.split(/(?<=[.!?])["')\]]*\s+/).map((s) => s.trim()).filter((s) => /\w/.test(s)).length;

const CHECKS = {
  "punctuation:no_comma": (t) => !t.includes(","),

  "length_constraints:number_words": (t, k) => cmp(k.relation, countWords(t), k.num_words),
  "length_constraints:number_sentences": (t, k) => cmp(k.relation, countSentences(t), k.num_sentences),
  "length_constraints:number_paragraphs": (t, k) => {
    const paras = t.split(/\s?\*\*\*\s?/);
    let n = paras.length;
    for (let i = 0; i < paras.length; i++) {
      if (!paras[i].trim()) {
        if (i === 0 || i === paras.length - 1) n--;
        else return false;
      }
    }
    return n === k.num_paragraphs;
  },
  "length_constraints:nth_paragraph_first_word": (t, k) => {
    const paras = t.split(/\n\n/);
    let n = paras.length;
    for (const p of paras) if (!p.trim()) n--;
    if (k.nth_paragraph > n) return false;
    const para = (paras[k.nth_paragraph - 1] ?? "").trim();
    if (!para) return false;
    let word = para.split(/\s+/)[0].trim().replace(/^'+/, "").replace(/^"+/, "");
    let first = "";
    for (const ch of word) {
      if (".,?!'\"".includes(ch)) break;
      first += ch.toLowerCase();
    }
    return n === k.num_paragraphs && first === String(k.first_word).toLowerCase();
  },

  "keywords:existence": (t, k) => k.keywords.every((w) => new RegExp(esc(w), "i").test(t)),
  "keywords:forbidden_words": (t, k) => !k.forbidden_words.some((w) => new RegExp(`\\b${esc(w)}\\b`, "i").test(t)),
  "keywords:frequency": (t, k) => cmp(k.relation, (t.match(new RegExp(esc(k.keyword), "gi")) ?? []).length, k.frequency),
  "keywords:letter_frequency": (t, k) => {
    const n = [...t.toLowerCase()].filter((c) => c === k.letter.toLowerCase()).length;
    return cmp(k.let_relation, n, k.let_frequency);
  },

  "detectable_content:number_placeholders": (t, k) => (t.match(/\[.*?\]/g) ?? []).length >= k.num_placeholders,
  "detectable_content:postscript": (t, k) => {
    const marker = k.postscript_marker;
    const re = marker === "P.P.S" ? /\s*p\.\s?p\.\s?s.*$/m
      : marker === "P.S." ? /\s*p\.\s?s\..*$/m
      : new RegExp(`\\s*${esc(marker.toLowerCase())}.*$`, "m");
    return re.test(t.toLowerCase());
  },

  "detectable_format:number_bullet_lists": (t, k) =>
    (t.match(/^\s*\*[^*].*$/gm) ?? []).length + (t.match(/^\s*-.*$/gm) ?? []).length === k.num_bullets,
  "detectable_format:number_highlighted_sections": (t, k) => {
    let n = 0;
    for (const m of t.match(/\*[^\n*]*\*/g) ?? []) if (m.replace(/^\*+|\*+$/g, "").trim()) n++;
    for (const m of t.match(/\*\*[^\n*]*\*\*/g) ?? []) if (m.slice(2, -2).trim()) n++;
    return n >= k.num_highlights;
  },
  "detectable_format:multiple_sections": (t, k) =>
    t.split(new RegExp(`\\s?${esc(k.section_spliter)}\\s?\\d+\\s?`)).length - 1 >= k.num_sections,
  "detectable_format:json_format": (t) => {
    const v = t.trim().replace(/^```(json|Json|JSON)?/, "").replace(/```$/, "").trim();
    try { JSON.parse(v); return true; } catch { return false; }
  },
  "detectable_format:title": (t) => (t.match(/<<[^\n]+>>/g) ?? []).some((m) => m.slice(2, -2).trim()),
  "detectable_format:constrained_response": (t) =>
    ["My answer is yes.", "My answer is no.", "My answer is maybe."].some((o) => t.trim().includes(o)),

  "combination:two_responses": (t) => {
    const parts = t.split("******");
    const valid = [];
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i].trim()) {
        if (i !== 0 && i !== parts.length - 1) return false;
      } else valid.push(parts[i]);
    }
    return valid.length === 2 && valid[0].trim() !== valid[1].trim();
  },
  "combination:repeat_prompt": (t, k) => t.trim().toLowerCase().startsWith(k.prompt_to_repeat.trim().toLowerCase()),

  "startend:end_checker": (t, k) => t.trim().replace(/^"+|"+$/g, "").trim().toLowerCase().endsWith(k.end_phrase.trim().toLowerCase()),
  "startend:quotation": (t) => { const v = t.trim(); return v.length > 1 && v[0] === '"' && v.at(-1) === '"'; },

  "change_case:english_lowercase": (t) => t === t.toLowerCase() && /\p{L}/u.test(t),
  "change_case:english_capital": (t) => t === t.toUpperCase() && /\p{L}/u.test(t),
  "change_case:capital_word_frequency": (t, k) => {
    const n = (t.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => /\p{Lu}/u.test(w) && w === w.toUpperCase()).length;
    return cmp(k.capital_relation, n, k.capital_frequency);
  },
};

/** Short human description of one instruction, for the results checklist. */
export function describe(id, k = {}) {
  const rel = (r) => (r === "less than" ? "fewer than" : "at least");
  const D = {
    "punctuation:no_comma": "No commas at all",
    "length_constraints:number_words": `${rel(k.relation)} ${k.num_words} words`,
    "length_constraints:number_sentences": `${rel(k.relation)} ${k.num_sentences} sentences`,
    "length_constraints:number_paragraphs": `Exactly ${k.num_paragraphs} paragraphs separated by ***`,
    "length_constraints:nth_paragraph_first_word": `${k.num_paragraphs} paragraphs; paragraph ${k.nth_paragraph} starts with "${k.first_word}"`,
    "keywords:existence": `Include: ${(k.keywords ?? []).join(", ")}`,
    "keywords:forbidden_words": `Never use: ${(k.forbidden_words ?? []).join(", ")}`,
    "keywords:frequency": `"${k.keyword}" ${rel(k.relation)} ${k.frequency} times`,
    "keywords:letter_frequency": `Letter "${k.letter}" ${rel(k.let_relation)} ${k.let_frequency} times`,
    "detectable_content:number_placeholders": `At least ${k.num_placeholders} [placeholders]`,
    "detectable_content:postscript": `A postscript starting with ${k.postscript_marker}`,
    "detectable_format:number_bullet_lists": `Exactly ${k.num_bullets} bullet points`,
    "detectable_format:number_highlighted_sections": `At least ${k.num_highlights} *highlighted* sections`,
    "detectable_format:multiple_sections": `At least ${k.num_sections} sections marked "${k.section_spliter} X"`,
    "detectable_format:json_format": "Whole answer is valid JSON",
    "detectable_format:title": "A title in <<double angle brackets>>",
    "detectable_format:constrained_response": "Answer with one of the given options",
    "combination:two_responses": "Two different answers separated by ******",
    "combination:repeat_prompt": "Repeat the request word for word first",
    "startend:end_checker": `End with "${k.end_phrase}"`,
    "startend:quotation": "Wrap the whole answer in double quotes",
    "change_case:english_lowercase": "All lowercase",
    "change_case:english_capital": "ALL CAPITALS",
    "change_case:capital_word_frequency": `ALL-CAPS words ${rel(k.capital_relation)} ${k.capital_frequency} times`,
  };
  return D[id] ?? id;
}

/** Check a response against all of a prompt's instructions. */
export function checkAll(text, ids, kwargs) {
  return ids.map((id, i) => {
    const fn = CHECKS[id];
    return { id, label: describe(id, kwargs[i]), ok: fn ? Boolean(fn(text, kwargs[i] ?? {})) : false };
  });
}

export const SUPPORTED = Object.keys(CHECKS);
