// The page that opens a paper from the papers folder; if it is not saved yet, it is saved first (the work is in open-core.js;
// background.js does it without this page when it can). Kinds of request:
//   ?id=2301.12345[&v=v2]   an arXiv paper (no version = the latest one)
//   ?id=<key>&local=1       the newest saved copy, without going online (used by the library)
//   ?id=<key>&journal=1     the saved journal version (used by the library)
//   ?doi=...&pdf=...        a journal PDF link that was clicked on a publisher site
//   ?ads=<bibcode>&pdf=...  a scanned article of NASA ADS (old papers, often without a DOI), with &title= and &authors=
//                           (JSON) as the ADS page declared them
//   ?id=...[&v=v2]&save=1   save an arXiv paper without opening it ("Add to library" in Today's arXiv), then hand
//                           over to the library tab, which highlights it; &title=, &authors= (JSON) and &n= (author
//                           count) as Today's arXiv knows them, used if arXiv's API does not answer
const msgEl = document.getElementById("msg");
const grantBtn = document.getElementById("grant");
const grantHint = document.getElementById("grant-hint");
const fallbackEl = document.getElementById("fallback");
const inChromeBtn = document.getElementById("inchrome");
let workDir = null; // the papers folder
const params = new URLSearchParams(location.search);
const arxivId = params.get("id");
const localOnly = params.get("local") === "1"; // open the newest saved version; never go online
const journalOnly = params.get("journal") === "1"; // open the saved journal version
const saveOnly = params.get("save") === "1"; // save, do not open
const quietSave = params.get("quiet") === "1"; // with save: tell the library tab only to read its list again (no jump, no highlight), then close
const wantedVersion = params.get("v"); // e.g. "v2"; null means "the latest version"
const journalDoiParam = params.get("doi");
const journalPdfUrl = params.get("pdf");
const adsBibcode = params.get("ads");
const sourceTab = Number(params.get("src")) || null; // the publisher tab where the PDF link was clicked
const manualEl = document.getElementById("manual");
const say = (text) => (msgEl.textContent = text);
const parseAuthors = () => {
  try {
    return JSON.parse(params.get("authors") || "[]").filter((a) => typeof a === "string");
  } catch (e) {
    return [];
  }
};
// What the address asks for, as open-core.js takes it.
const req = { id: arxivId, version: wantedVersion, local: localOnly, journal: journalOnly, save: saveOnly, doi: journalDoiParam, pdf: journalPdfUrl,
  bibcode: adsBibcode, title: params.get("title") || "", authors: parseAuthors(), n: Number(params.get("n")) || 0, src: sourceTab };

// Show a PDF, in a Chrome tab or in the external PDF app, depending on the setting.
async function show(fileHandle) {
  const { openMode, viewer } = await getOpenSettings();
  if (openMode === "external") {
    try {
      msgEl.textContent = tr("ext.opening");
      await openExternally(workDir, fileHandle.name, viewer);
      msgEl.textContent = tr("ext.opened");
      const tab = await chrome.tabs.getCurrent();
      if (tab) setTimeout(() => chrome.tabs.remove(tab.id), 300); // this helper tab is no longer needed
      return;
    } catch (e) {
      msgEl.textContent = tr("ext.failed", { msg: e.message });
      inChromeBtn.hidden = false;
      inChromeBtn.onclick = () => showInChrome(fileHandle);
      return;
    }
  }
  await showInChrome(fileHandle);
}

async function showInChrome(fileHandle) {
  const file = await noteSlowRead(fileHandle.getFile(), fileHandle.name);
  const url = URL.createObjectURL(new Blob([file], { type: "application/pdf" }));
  location.replace(url);
}

// Tell an open library tab (it answers "shown", comes to the front and highlights the paper) and close this tab;
// with no library tab, this tab becomes the library.
async function handOverToLibrary(id) {
  if (quietSave) { // (saved from a list inside the library itself, e.g. an INSPIRE result: the library stays as it is)
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel("papurr");
      channel.postMessage({ type: "added", id, quiet: true });
      channel.close();
    }
    const tab = await chrome.tabs.getCurrent();
    if (tab) await chrome.tabs.remove(tab.id);
    return;
  }
  const shown = await askLibraryToShow(id, "added");
  const tab = await chrome.tabs.getCurrent();
  if (shown) {
    if (tab) await chrome.tabs.remove(tab.id);
    return;
  }
  if (tab) await chrome.tabs.update(tab.id, { active: true });
  goTo("library.html?highlight=" + encodeURIComponent(id));
}

function goTo(url) {
  location.replace(url);
}

async function run(dir) {
  const r = await prepareOpen(dir, req, say);
  if (r.saved) {
    say(tr("save.done"));
    return handOverToLibrary(r.key);
  }
  if (r.added) announceAdded(r.key); // (e.g. Today's arXiv ticks the paper it asked to be added and opened)
  await markOpened(r.key);
  await show(r.handle);
}

function fail(e) {
  logProblem("open", e);
  if (e.name === "StalledError") showStalled(msgEl, e);
  else msgEl.textContent = tr("err.generic", { msg: e.message });
  if (e instanceof IndexError && e.kind !== "newer") msgEl.textContent += tr("err.repair");
  if (e.name === "NotFoundError") msgEl.textContent = tr("folder.notfound");
  if (journalPdfUrl) {
    fallbackEl.href = journalPdfUrl; // so the click is never a dead end
    fallbackEl.hidden = false;
    manualEl.textContent = tr("dl.manual", { folder: (workDir && workDir.name) || tr("dl.manual.folder") });
    manualEl.hidden = false;
  }
}

async function main() {
  await i18nReady; // texts below depend on the language
  msgEl.textContent = tr("open.preparing");
  // (only Papurr's own pages open this page; a malformed request is still refused rather than half done)
  const malformed = (arxivId && !localOnly && !journalOnly && !/^(\d{4}\.\d{4,5}|[a-z-]+(\.[A-Z]{2})?\/\d{7})$/.test(arxivId)) ||
    (wantedVersion && !/^v\d+$/.test(wantedVersion)) || (adsBibcode && !isBibcode(adsBibcode));
  if ((!arxivId && !journalDoiParam && !adsBibcode) || malformed) {
    msgEl.textContent = tr("open.nopaper");
    return;
  }
  try {
    const dir = await loadDir();
    workDir = dir;
    if (!dir) {
      msgEl.textContent = tr("open.nofolder");
      return;
    }
    if ((await folderPermission(dir)) !== "granted") {
      msgEl.textContent = tr("grant.msg", { name: dir.name });
      grantBtn.hidden = false;
      grantHint.hidden = false;
      grantBtn.onclick = async () => {
        if ((await dir.requestPermission({ mode: "readwrite" })) === "granted") {
          grantBtn.hidden = true;
          grantHint.hidden = true;
          withBusy("", () => run(dir)).catch(fail);
        }
      };
      return;
    }
    await withBusy("", () => run(dir));
  } catch (e) {
    fail(e);
  }
}

main();
