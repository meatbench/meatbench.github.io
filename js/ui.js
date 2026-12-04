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

// The illustrated meat slab behind the hero, the Daily ticket and the share image (img/meat.webp).
export const MEAT_URL = new URL("../img/meat.webp", import.meta.url).href;
let meatImage;
/** The meat texture as a loaded Image for canvas drawing, or null if it can't load. */
export function loadMeat() {
  return (meatImage ??= new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = MEAT_URL;
  }));
}

/** The logo, downsampled to a few pixels (the hero's dial-up "meat.gif"). Scale it up with image-rendering: pixelated. */
export function pixelSteak(size = 20) {
  const img = h("img", { class: "px-steak", alt: "", width: size, height: size });
  loadLogo().then((logo) => {
    if (!logo) return;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    c.getContext("2d").drawImage(logo, 0, 0, size, size);
    img.src = c.toDataURL();
  });
  return img;
}

/* The ARC-AGI palette, as on the puzzles and in the launch video. */
export const ARC_COLORS = ["#0074D9", "#FF4136", "#2ECC40", "#FFDC00", "#AAAAAA", "#F012BE", "#FF851B", "#7FDBFF", "#870C25", "#000000"];
const cellHash = (x, y, s) => { let v = Math.imul(x + s * 31, 374761393) + Math.imul(y + s * 17, 668265263) | 0; v = Math.imul(v ^ (v >>> 13), 1274126177); return ((v ^ (v >>> 16)) >>> 0) / 4294967296; };
/** Fill a canvas context with a wall of ARC-colored cells. Same seed, same wall. */
export function arcWall(ctx, w, h, cell, seed = 1) {
  ctx.fillStyle = "#111";
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y * cell < h; y++) for (let x = 0; x * cell < w; x++) {
    ctx.fillStyle = ARC_COLORS[Math.floor(cellHash(x, y, seed) * ARC_COLORS.length)];
    ctx.fillRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2);
  }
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
