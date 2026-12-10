// The time limits of common.js: nothing waits for ever; a write is never cut short.
const fs = require("fs"), vm = require("vm"), path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "extension", "common.js"), "utf8");
let passed = 0, failed = 0;
const check = (name, cond, extra) => { cond ? passed++ : failed++; console.log((cond ? "ok   " : "FAIL ") + name + (cond ? "" : "  -> " + (extra || ""))); };
const never = () => new Promise(() => {});
let fetchImpl = never;
const ctx = { console, URL, AbortController, setTimeout, clearTimeout, TextEncoder, tr: (k, v) => k + (v ? JSON.stringify(v) : ""),
  window: { PAPURR_WAITS: { permission: 50, net: 50, netTotal: 200, helper: 50 } }, fetch: (u, o) => fetchImpl(u, o),
  chrome: { runtime: { sendNativeMessage: never }, storage: { local: { get: async () => ({}), set: async () => {} } } } };
vm.createContext(ctx);
vm.runInContext(src + "\nthis.api = { folderPermission, answerWithin, fetchTimed, askNative, readFileText };", ctx);
const { folderPermission, answerWithin, fetchTimed, askNative, readFileText } = ctx.api;
const err = (p) => p.then(() => null, (e) => e);
(async () => {
  let e = await err(folderPermission({ queryPermission: never }));
  check("a permission question without an answer ends as StalledError", e && e.name === "StalledError" && e.message === "folder.stalled", e && e.message);
  check("an answered permission question is passed on", (await folderPermission({ queryPermission: async () => "granted" })) === "granted");
  e = await err(folderPermission({ queryPermission: async () => { throw new TypeError("boom"); } }));
  check("a failing permission question keeps its own error", e && e.name === "TypeError");
  e = await err(fetchTimed("https://slow.example/x"));
  check("a site that never answers ends with an error that names it", e && e.name === "StalledError" && e.message.includes("slow.example"), e && e.message);
  let signal;
  fetchImpl = async (u, o) => { signal = o.signal; return { ok: true, status: 200 }; };
  const res = await fetchTimed("https://fast.example/x", { credentials: "include" });
  check("an answered request is passed on, not aborted at the start limit", res.status === 200 && !signal.aborted);
  await new Promise((r) => setTimeout(r, 300));
  check("a transfer that is still not over at the total limit is aborted", signal.aborted);
  e = await err(askNative({ action: "ping" }));
  check("a helper that never answers ends with an error", e && e.name === "StalledError");
  const slow = { getFileHandle: async () => ({ getFile: () => new Promise((r) => setTimeout(() => r({ text: async () => "late" }), 150)) }) };
  check("a slow read from the folder is waited for, not given up", (await readFileText(slow, "index.json")) === "late");
  console.log("passed: " + passed + " failed: " + failed);
})();
