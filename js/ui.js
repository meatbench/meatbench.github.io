// Tiny DOM helper: h("div", {class: "x", onclick: fn}, child, "text", ...)
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") {
      for (const [prop, val] of Object.entries(v)) {
        if (prop.startsWith("--")) el.style.setProperty(prop, val);
        else el.style[prop] = val;
      }
    }
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// The Meatbench logo (logo.svg in the site root).
export const LOGO_URL = new URL("../logo.svg", import.meta.url).href;
export const logoMark = () => h("img", { class: "logo-mark", src: LOGO_URL, alt: "", width: 512, height: 512 });
let logoImage;
/** The logo as a loaded Image for canvas drawing, or null if it can't load. */
export function loadLogo() {
  return (logoImage ??= new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = LOGO_URL;
  }));
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

/** Simple stopwatch that reports seconds. */
export function stopwatch() {
  const t0 = performance.now();
  return () => (performance.now() - t0) / 1000;
}

export function fmtDuration(sec) {
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}
