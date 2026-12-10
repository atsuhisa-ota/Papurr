// Settings → "Report a problem": one button that gathers what is needed to find out why something does not work, and
// copies it so that the user can paste it into an issue or an AI chat. Nothing is sent anywhere, and nothing personal is
// meant to be in it: no paper titles or numbers, no profile, notes or tags, no folder name or path. Every check has a time
// limit, so the report is made even when the thing being checked never answers.
const DIAG_MS = 10000;

// An error message with anything that could identify a paper, a person or a place taken out.
function scrubProblem(text, folderName) {
  let s = String(text || "");
  if (folderName) s = s.split(folderName).join("<folder>");
  return s
    .replace(/\b[a-z-]+:\/\/[^\s"')]+/gi, "<address>")
    .replace(/(?:[A-Za-z]:\\|\\\\|~\/|\/(?:Users|home|Volumes|mnt|media|private|tmp|var)\/)[^\n"']*/g, "<path>")
    .replace(/\b10\.\d{4,9}[\/_][^\s"')]+/g, "<doi>")
    .replace(/\b\d{4}\.\d{4,5}(v\d+)?\b/g, "<arxiv>")
    .replace(/\b[a-z-]+(\.[A-Z]{2})?[\/_]\d{7}(v\d+)?\b/g, "<arxiv>")
    .replace(/\b(18|19|20)\d\d[A-Za-z&.][A-Za-z0-9&.]{13}[A-Z.]\b/g, "<bibcode>")
    .replace(/[^\s"'<>]+\.(pdf|md|json)\b/gi, "<file>")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "<email>")
    .replace(/(["“「])[^"”」\n]{12,}(["”」])/g, "$1<text>$2")
    .slice(0, 200);
}

async function diagStep(name, run) {
  const started = Date.now();
  try {
    const out = await answerWithin(run(), waitMs("diag", DIAG_MS), "no answer within " + DIAG_MS / 1000 + " s");
    return { line: name + ": ok (" + (Date.now() - started) + " ms)" + (out ? " " + out : "") };
  } catch (e) {
    return { line: name + ": FAILED (" + (Date.now() - started) + " ms) " + e.name + ": " + e.message, failed: true };
  }
}

async function buildDiagnostics() {
  const lines = [];
  let folderName = "";
  const add = async (name, run) => {
    const r = await diagStep(name, run);
    lines.push(r.line);
    return !r.failed;
  };
  const nav = typeof navigator !== "undefined" ? navigator : {};
  lines.push("Papurr " + chrome.runtime.getManifest().version);
  lines.push("Browser: " + ((/(Chrome|Chromium|Edg)\/[\d.]+/.exec(nav.userAgent || "") || ["?"])[0]));
  await add("system", async () => (await chrome.runtime.getPlatformInfo()).os);
  await add("settings", async () => {
    const s = await chrome.storage.local.get(["language", "openMode", "captureEnabled", "todayNotify", "ai", "arxivCategories", "updateCheck"]);
    return "language=" + (s.language || "auto") + " open=" + (s.openMode || "chrome") + " snatch=" + (s.captureEnabled !== false) + " notify=" + !!s.todayNotify + " updateCheck=" + !!s.updateCheck + " ai=" + !!(s.ai && s.ai.enabled) + " categories=" + (s.arxivCategories || []).length;
  });
  let dir = null;
  await add("folder handle", async () => {
    dir = await loadDir();
    folderName = (dir && dir.name) || "";
    return dir ? "stored" : "none chosen";
  });
  if (dir) {
    let granted = false;
    await add("folder permission", async () => {
      const state = await dir.queryPermission({ mode: "readwrite" });
      granted = state === "granted";
      return state;
    });
    if (granted) await add("index.json", async () => Object.keys(await readIndex(dir)).length + " papers");
  }
  await add("helper", async () => {
    const r = await chrome.runtime.sendNativeMessage(NATIVE_HOST, { action: "ping", viewer: "" });
    return r && r.ok ? "registered" : "answered with a problem";
  });
  await add("locks", async () => {
    if (!nav.locks || !nav.locks.query) return "n/a";
    const q = await nav.locks.query();
    return "held=" + q.held.map((l) => l.name).join(",") + " waiting=" + q.pending.length;
  });
  await add("notifications", async () => {
    if (!chrome.permissions || !(await chrome.permissions.contains({ permissions: ["notifications"] }))) return "not allowed";
    const level = await chrome.notifications.getPermissionLevel();
    const { todayNotifyState, todayNotifyLast } = await chrome.storage.local.get(["todayNotifyState", "todayNotifyLast"]);
    return "chrome=" + level + " state=" + JSON.stringify(todayNotifyState || null) + " last=" + JSON.stringify(todayNotifyLast || null);
  });
  await add("connection", async () => {
    const c = await checkConnection();
    return c.verdict + " (online=" + c.r.online + " inspire=" + c.r.inspire + " arxiv=" + c.r.arxiv + " api=" + c.r.api + ")";
  });
  const { problemLog } = await chrome.storage.local.get("problemLog").catch(() => ({}));
  lines.push("recent errors: " + (Array.isArray(problemLog) && problemLog.length ? "" : "none"));
  for (const p of Array.isArray(problemLog) ? problemLog : []) lines.push("  " + p.at + " " + p.where + " " + p.name + ": " + p.message);
  const { netLog } = await chrome.storage.local.get("netLog").catch(() => ({}));
  lines.push("recent requests (arXiv API, INSPIRE): " + (Array.isArray(netLog) && netLog.length ? "" : "none"));
  for (const n of Array.isArray(netLog) ? netLog : []) lines.push("  " + n.at + " " + n.host + " " + n.what);
  // (scrubbed as a whole, line by line, so that nothing added above can slip through)
  return lines.map((l) => scrubProblem(l, folderName.length > 2 ? folderName : "").trimEnd()).join("\n");
}

function initDiagnostics() {
  const button = document.getElementById("diag-copy");
  if (!button) return;
  const status = document.getElementById("diag-status");
  const out = document.getElementById("diag-out");
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = tr("diag.working");
    out.hidden = true;
    try {
      const text = await buildDiagnostics();
      out.value = text;
      out.hidden = false; // (shown, so the user sees what is being passed on)
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = tr("diag.copied");
      } catch (e) {
        status.textContent = tr("diag.copyfail");
      }
    } catch (e) {
      status.textContent = tr("err.generic", { msg: e.message });
    } finally {
      button.disabled = false;
    }
  });
}
