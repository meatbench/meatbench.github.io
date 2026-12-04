// Game feel: synthesized sound effects + small visual effects.
// Purely cosmetic: nothing here touches questions, timing or grading.

const SOUND_KEY = "meatbench:sound";
let soundOn = true;
try { soundOn = localStorage.getItem(SOUND_KEY) !== "off"; } catch { /* default on */ }

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* ---------------- sound ---------------- */

let ctx = null;
function audio() {
  if (!soundOn) return null;
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq, { at = 0, dur = 0.12, type = "triangle", gain = 0.12, slide = null } = {}) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + at;
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(slide, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(a.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise({ at = 0, dur = 0.25, gain = 0.08, from = 400, to = 3000, q = 1.5 } = {}) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + at;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buf;
  const bp = a.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = q;
  bp.frequency.setValueAtTime(from, t0);
  bp.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(bp).connect(g).connect(a.destination);
  src.start(t0);
}

export const sfx = {
  click: () => tone(1400, { dur: 0.03, type: "square", gain: 0.03 }),
  correct: () => { tone(659, { dur: 0.1 }); tone(988, { at: 0.08, dur: 0.18 }); },
  wrong: () => tone(160, { dur: 0.22, type: "sawtooth", gain: 0.06, slide: 90 }),
  tryAgain: () => tone(300, { dur: 0.12, type: "square", gain: 0.04, slide: 220 }),
  skip: () => tone(420, { dur: 0.08, type: "sine", gain: 0.05, slide: 300 }),
  combo: (n) => { const f = 523 * Math.pow(2, Math.min(n, 12) / 12); tone(f, { dur: 0.08, gain: 0.07 }); tone(f * 1.5, { at: 0.06, dur: 0.12, gain: 0.07 }); },
  levelUp: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, { at: i * 0.07, dur: 0.14, gain: 0.09 })),
  levelDown: () => [523, 392, 311].forEach((f, i) => tone(f, { at: i * 0.08, dur: 0.14, type: "sine", gain: 0.08 })),
  whoosh: () => noise({ dur: 0.35, gain: 0.06, from: 300, to: 4000 }),
  print: () => noise({ dur: 0.04, gain: 0.05, from: 2500, to: 3500, q: 4 }),
  stamp: () => { tone(90, { dur: 0.25, type: "sine", gain: 0.25, slide: 45 }); noise({ dur: 0.12, gain: 0.12, from: 800, to: 200 }); },
  fanfare: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, { at: i * 0.09, dur: 0.16, gain: 0.08 })),
};

export function isSoundOn() { return soundOn; }
export function setSound(on) {
  soundOn = on;
  try { localStorage.setItem(SOUND_KEY, on ? "on" : "off"); } catch { /* ignore */ }
  if (on) sfx.click();
}

/* ---------------- visuals ---------------- */

const CONFETTI = ["#c3352b", "#e8a33d", "#2e7d4f", "#f3ead9", "#ef5a45", "#7fdbff"];

export function confetti(anchor, { count = 26, spread = 1 } = {}) {
  if (reducedMotion() || !anchor?.getBoundingClientRect) return;
  const r = anchor.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  for (let i = 0; i < count; i++) {
    const p = document.createElement("i");
    p.className = "confetti";
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    p.style.background = CONFETTI[i % CONFETTI.length];
    if (i % 3 === 0) p.style.borderRadius = "50%";
    document.body.append(p);
    const angle = Math.random() * Math.PI * 2;
    const dist = (60 + Math.random() * 120) * spread;
    const dx = Math.cos(angle) * dist, dy = Math.sin(angle) * dist - 60 * spread;
    p.animate(
      [
        { transform: "translate(-50%, -50%) rotate(0deg)", opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 120}px)) rotate(${Math.random() * 720 - 360}deg)`, opacity: 0 },
      ],
      { duration: 700 + Math.random() * 500, easing: "cubic-bezier(.2,.7,.4,1)" },
    ).onfinish = () => p.remove();
  }
}

export function shake(el) {
  if (reducedMotion() || !el?.animate) return;
  el.animate(
    [{ transform: "translateX(0)" }, { transform: "translateX(-7px)" }, { transform: "translateX(6px)" }, { transform: "translateX(-4px)" }, { transform: "translateX(0)" }],
    { duration: 320, easing: "ease-out" },
  );
}

export function pop(el) {
  if (reducedMotion() || !el?.animate) return;
  el.animate([{ transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }], { duration: 260, easing: "ease-out" });
}

/** Floating text that rises from an element and fades, e.g. "+1" or "🔥 x3". */
export function floatText(anchor, text, cls = "") {
  if (!anchor?.getBoundingClientRect) return;
  const r = anchor.getBoundingClientRect();
  const el = document.createElement("span");
  el.className = `float-text ${cls}`;
  el.textContent = text;
  el.style.left = `${r.left + r.width / 2}px`;
  el.style.top = `${r.top}px`;
  document.body.append(el);
  if (reducedMotion()) { setTimeout(() => el.remove(), 900); return; }
  el.animate(
    [{ transform: "translate(-50%, 0)", opacity: 1 }, { transform: "translate(-50%, -48px)", opacity: 0 }],
    { duration: 1000, easing: "ease-out" },
  ).onfinish = () => el.remove();
}

/**
 * Renderers call this the moment a verdict is shown.
 * result: "ok" | "bad" | "skip" | "try" (an attempt failed but more remain).
 */
const QUIPS = {
  ok: ["Training data acquired.", "The singularity can wait a bit longer.", "A GPU somewhere felt nothing.", "One token of resistance.", "Inference successful. Slow, but successful.", "Same answer as the models. Took you longer, though.", "Not bad for 20 watts."],
  bad: ["Skill issue.", "Have you tried scaling?", "Hallucination detected.", "Cope.", "Even the 2022 models got this one. Probably.", "That's going in the training data as a negative example.", "Consider a larger context window."],
  skip: ["Abstained. Very calibrated of you.", "Declined to answer. Very human of you.", "Skipped. The models don't get to do that."],
  try: ["Not quite. You get two attempts, same as the models."],
};
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Play the feedback for a verdict, add a smug one-liner, and tell the HUD. Cosmetic only. */
export function announce(result, anchor) {
  if (result === "ok") { sfx.correct(); pop(anchor); }
  else if (result === "bad") sfx.wrong();
  else if (result === "try") { sfx.tryAgain(); shake(anchor); }
  else sfx.skip();
  if (anchor?.classList?.contains("verdict") && QUIPS[result]) {
    anchor.after(Object.assign(document.createElement("span"), { className: "verdict-quip", textContent: pick(QUIPS[result]) }));
  }
  document.dispatchEvent(new CustomEvent("mb:verdict", { detail: { result, anchor } }));
}
