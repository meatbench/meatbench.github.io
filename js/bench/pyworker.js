// Module worker that runs Python via the self-hosted Pyodide runtime.
// Messages in:  {id, kind: "check" | "test", code, test?, entry?}
// Messages out: {id, ok, error?}   plus {ready: true} once loaded.
import { loadPyodide } from "../../vendor/pyodide/pyodide.mjs";

const pyodideReady = loadPyodide({ indexURL: new URL("../../vendor/pyodide/", import.meta.url).href });
pyodideReady.then(() => postMessage({ ready: true }), (err) => postMessage({ ready: false, error: String(err) }));

const lastLines = (msg, n = 6) => String(msg).trim().split("\n").slice(-n).join("\n");

self.onmessage = async ({ data }) => {
  const { id, kind, code, test, entry } = data;
  let py;
  try {
    py = await pyodideReady;
  } catch (err) {
    postMessage({ id, ok: false, error: `Python failed to load: ${err}` });
    return;
  }
  const ns = py.globals.get("dict")();
  try {
    ns.set("__src", code);
    if (kind === "check") {
      py.runPython("compile(__src, '<your code>', 'exec')", { globals: ns });
    } else {
      py.runPython(`${code}\n\n${test}\n\ncheck(${entry})\n`, { globals: ns });
    }
    postMessage({ id, ok: true });
  } catch (err) {
    postMessage({ id, ok: false, error: lastLines(err.message ?? err) });
  } finally {
    ns.destroy();
  }
};
