// ---- Never wait for ever ----
// The browser, the disk (a cloud folder), the network or the helper may simply not answer: no error, no result. Every
// page must then say what is going on instead of staying on "Loading...". (Seen on a Mac after a restart: the
// permission question about the stored folder handle was never answered; choosing the folder again helped.)
// Only waiting is limited. A write to a file is never abandoned half-way.
const waitMs = (name, usual) => (typeof window !== "undefined" && window.PAPURR_WAITS && window.PAPURR_WAITS[name]) || usual; // (tests shorten the waits)

class StalledError extends Error {
  constructor(message) { super(message); this.name = "StalledError"; }
}

// `promise`, or a StalledError with `message` if it has not settled within `ms`.
function answerWithin(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new StalledError(message)), ms);
    Promise.resolve(promise).then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

// The state of the permission for the papers folder ("granted" | "prompt" | "denied"). Pages never call queryPermission
// themselves. The stored handle is kept: only the user replaces it (Settings → Choose folder).
const folderPermission = (dir) => answerWithin(dir.queryPermission({ mode: "readwrite" }), waitMs("permission", 8000), tr("folder.stalled"));

// While `promise` (a read from the folder, which a cloud service may have to download first) takes long, a note on the
// page says so. The wait itself goes on.
async function noteSlowRead(promise, name) {
  if (typeof document === "undefined" || !document.body || !document.createElement) return promise;
  let note = null;
  const timer = setTimeout(() => {
    note = document.createElement("div");
    note.className = "slow-note";
    note.setAttribute("role", "status");
    note.textContent = tr("folder.slow", { name });
    document.body.append(note);
  }, waitMs("slow", 6000));
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    if (note) note.remove();
  }
}

// fetch with limits: for the answer to start (`startMs`) and for the whole transfer (`totalMs`, which also ends a body
// that stops half-way). The error names the site.
async function fetchTimed(url, options, { startMs = 60000, totalMs = 600000 } = {}) {
  if (typeof AbortController !== "function") return fetch(url, options);
  const controller = new AbortController();
  const message = () => tr("net.noanswer", { host: (/\/\/([^\/?#]+)/.exec(String(url)) || [])[1] || String(url) });
  const total = setTimeout(() => controller.abort(new StalledError(message())), waitMs("netTotal", totalMs));
  if (total && total.unref) total.unref(); // (node, in the tests)
  try {
    return await answerWithin(fetch(url, { ...options, signal: controller.signal }), waitMs("net", startMs), message());
  } catch (e) {
    clearTimeout(total);
    if (e instanceof StalledError) controller.abort(e);
    throw e;
  }
}

// A message to the helper program, which may hang (e.g. while searching a slow disk for the folder).
const askNative = (message, ms = 150000) => answerWithin(chrome.runtime.sendNativeMessage(NATIVE_HOST, message), waitMs("helper", ms), tr("helper.noanswer"));

// Shared helpers for remembering the chosen papers folder inside the browser.
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("papers", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveDir(handle) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(handle, "dir");
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function loadDir() {
  const read = async () => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction("kv").objectStore("kv").get("dir");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  };
  return answerWithin(read(), waitMs("permission", 8000), tr("folder.stalled"));
}

// ---- Sites watched for arXiv PDF links ----
const PUBLISHER_SITES = [
  "journals.aps.org", // APS (Physical Review)
  "link.springer.com", // Springer (JHEP, EPJC, Space Science Reviews, CMP, ...)
  "iopscience.iop.org", // IOP (JCAP, ApJ, ApJS, AJ, PASP, CQG, ...)
  "www.sciencedirect.com", // Elsevier (PLB, NPB, Icarus, Astroparticle Physics, ...)
  "academic.oup.com", // Oxford UP (PTEP, MNRAS, PASJ, ...)
  "www.aanda.org", // Astronomy & Astrophysics
  "www.nature.com", // Nature, Nature Astronomy, Nature Physics, ...
  "www.science.org", // Science
  "www.annualreviews.org", // Annual Review of Astronomy and Astrophysics, ...
  "onlinelibrary.wiley.com", // Wiley (Astronomische Nachrichten, Fortschritte der Physik, ...)
  "www.mdpi.com", // MDPI (Universe, Galaxies, Particles, ...)
  "scipost.org", // SciPost
];
// The publisher sites that earlier versions of the extension already offered (see addPublisherSites in background.js).
const FIRST_PUBLISHER_SITES = PUBLISHER_SITES.slice(0, 5);
const DEFAULT_SITES = ["arxiv.org", "inspirehep.net", "ui.adsabs.harvard.edu", ...PUBLISHER_SITES];

// Link icons shown for each paper. "template" is the link address; {id} is replaced by the arXiv ID.
const DEFAULT_DB_LINKS = [
  { host: "arxiv.org", name: "arXiv", label: "arXiv", color: "#b31b1b", template: "https://arxiv.org/abs/{id}" },
  { host: "inspirehep.net", name: "INSPIRE", label: "INSPIRE", color: "#1f5fa8", template: "https://inspirehep.net/arxiv/{id}" },
  { host: "ui.adsabs.harvard.edu", name: "NASA ADS", label: "ADS", color: "#3b4a6b", template: "https://ui.adsabs.harvard.edu/abs/arXiv:{id}/abstract" },
];

async function getDbLinks() {
  const { dbLinks } = await chrome.storage.local.get("dbLinks");
  // (An earlier version labelled the INSPIRE icon "iN"; a saved copy of the list is updated on the fly.)
  return dbLinks ? dbLinks.map((l) => (l.host === "inspirehep.net" && l.label === "iN" ? { ...l, label: "INSPIRE" } : l)) : DEFAULT_DB_LINKS;
}

async function getSites() {
  const { sites } = await chrome.storage.local.get("sites");
  return sites || DEFAULT_SITES;
}

// ---- Index (index.json in the papers folder) ----
//
// File format: { "schemaVersion": 3, "papers": { "<key>": entry, ... } }, where <key> is the arXiv ID
// (or "doi:<doi>" for a journal-only paper) and an entry looks like
//   { title, authors, authorCount, added, modified, doi?, tags?, versions: { v1: "2301.12345v1.pdf" }, journal?, note? }
// `note` is the file name of the paper's note ("2301.12345.md"). An entry may have a note and no PDF at all
// (schema 3; an older Papurr would drop such entries, so it must refuse the file - hence the version bump).
// Files from older versions of the extension (just the papers map, no schemaVersion) are read as well.
//
// Because the folder may live in a cloud-synced directory shared by several computers:
//  - every change goes through updateIndex(), which reads, changes and writes under a lock and skips
//    the write if nothing changed;
//  - an index that cannot be read is never overwritten (IndexError) - see the repair options in the library;
//  - the only per-computer data ("last opened") is kept in the browser, not in the shared file;
//  - sync conflict copies of the index (index (conflicted copy).json, ...) are merged entry by entry.
const INDEX_NAME = "index.json";
const BACKUP_NAME = "index.json.bak"; // one rolling backup, refreshed at most once a day
const DAMAGED_NAME = "index.damaged.json"; // the unreadable index, kept aside before it is replaced
const SCHEMA_VERSION = 3; // 3: entries may have a note and no PDF
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_AUTHORS = 5;
const UNVERSIONED = "unversioned";

// Strip characters not allowed in file names (also replaces the "/" in old-style IDs like hep-th/9901001)
const safeFileName = (s) => s.replace(/[\\/:*?"<>|\s]+/g, "_");

async function writePdf(dir, name, blob) {
  const fileHandle = await dir.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
  return fileHandle;
}

// A PDF already in the folder under the name Papurr would give the download (put there by hand, or by another program,
// and not in the library yet): it is used as it is and never overwritten (it may carry the user's annotations).
// Returns its handle, null if there is no such file; a file of that name that is not a PDF is left alone (error).
async function existingPdf(dir, name, adopted) {
  let handle;
  try {
    handle = await dir.getFileHandle(name);
  } catch (e) {
    if (e.name === "NotFoundError") return null;
    throw e;
  }
  if ((await (await handle.getFile()).slice(0, 5).text()) !== "%PDF-") throw new Error(tr("dl.exists", { name }));
  if (adopted) adopted();
  return handle;
}

class IndexError extends Error {
  constructor(message, kind) {
    super(message);
    this.name = "IndexError";
    this.kind = kind; // "damaged", "newer" or "missing"
  }
}

// Turn the text of an index file into the papers map (throws IndexError if it cannot be used).
function parseIndexText(text) {
  const damaged = () => new IndexError(tr("index.damaged"), "damaged");
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw damaged();
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw damaged();
  let papers = data; // legacy format: the file is the papers map itself
  if (typeof data.schemaVersion === "number") {
    if (data.schemaVersion > SCHEMA_VERSION) {
      throw new IndexError(tr("index.newer"), "newer");
    }
    papers = data.papers;
    if (!papers || typeof papers !== "object" || Array.isArray(papers)) throw damaged();
  }
  for (const entry of Object.values(papers)) {
    if (!entry || typeof entry !== "object") throw damaged();
    if (!entry.versions) {
      const parsed = parseFileName(entry.file || "");
      entry.versions = entry.file ? { [(parsed && parsed.version) || UNVERSIONED]: entry.file } : {};
      delete entry.file;
    }
    tidyEntry(entry);
  }
  return papers;
}

// Values of the wrong type (an index edited by hand, or written by another program) are put right, so that one odd
// entry cannot stop the whole library: a number becomes text, a single author or tag a list of one, and values that
// cannot mean anything (a version file that is not a name, a note that is not a file name) are left out.
function tidyEntry(entry) {
  const text = (v) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);
  const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(text).filter((x) => x !== null && x !== "");
  if (typeof entry.title !== "string") entry.title = text(entry.title) || "";
  if (!Array.isArray(entry.authors) || entry.authors.some((a) => typeof a !== "string")) entry.authors = list(entry.authors);
  if (typeof entry.authorCount !== "number" || !(entry.authorCount >= entry.authors.length)) entry.authorCount = Math.max(Number(entry.authorCount) || 0, entry.authors.length);
  if ("tags" in entry && (!Array.isArray(entry.tags) || entry.tags.some((t) => typeof t !== "string"))) {
    entry.tags = list(entry.tags);
    if (!entry.tags.length) delete entry.tags;
  }
  if (typeof entry.versions !== "object" || Array.isArray(entry.versions)) entry.versions = {};
  for (const [v, file] of Object.entries(entry.versions)) if (typeof file !== "string" || !file) delete entry.versions[v];
  if ("journal" in entry && (!entry.journal || typeof entry.journal !== "object" || typeof entry.journal.file !== "string" || !entry.journal.file)) delete entry.journal;
  for (const key of ["note", "doi", "added", "modified", "bibcode"]) if (key in entry && typeof entry[key] !== "string") delete entry[key];
}

// The text of a file in the papers folder, or null if there is no such file.
async function readFileText(dir, name) {
  try {
    return await noteSlowRead((async () => (await (await dir.getFileHandle(name)).getFile()).text())(), name);
  } catch (e) {
    if (e.name === "NotFoundError") return null;
    throw e;
  }
}

async function writeFileText(dir, name, text) {
  const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await writable.write(text);
  await writable.close(); // the new content replaces the old one in a single step
}

const serializeIndex = (papers) => JSON.stringify({ schemaVersion: SCHEMA_VERSION, papers }, null, 2);

// index.json is gone but earlier copies of it are in the folder (the backup, or a copy the sync made when it moved the
// file away): a new empty index here would silently hide the whole library, so the callers stop and the Library offers
// the way out. A folder that never had an index (no copy at all) simply starts a new one.
async function refuseMissingIndex(dir) {
  if ((await hasBackup(dir)) || (await findConflictCopies(dir)).length) throw new IndexError(tr("index.missing"), "missing");
}

async function readIndex(dir) {
  const text = await readFileText(dir, INDEX_NAME);
  if (text === null) await refuseMissingIndex(dir);
  return text === null ? {} : parseIndexText(text);
}

const withIndexLock = (fn) => withLock("paper-folder-index", fn);

function withLock(name, fn) {
  if (typeof navigator === "undefined" || !navigator.locks) return fn();
  // The lock is shared by all pages of the extension, so two tabs never change the same file at the same moment.
  // If it cannot be had for a long time (another tab is stuck), give up with a clear message instead of hanging.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  return navigator.locks
    .request(name, { signal: controller.signal }, async () => {
      clearTimeout(timer);
      return fn();
    })
    .catch((e) => {
      if (e.name === "AbortError") throw new Error(tr("lock.busy"));
      throw e;
    })
    .finally(() => clearTimeout(timer));
}

// Keep a copy of the last readable index, but only once a day so a synced folder is not flooded with writes.
async function refreshBackup(dir, goodText) {
  try {
    const existing = await (await dir.getFileHandle(BACKUP_NAME)).getFile();
    if (Date.now() - existing.lastModified < BACKUP_INTERVAL_MS) return;
  } catch (e) {
    if (e.name !== "NotFoundError") return;
  }
  try {
    await writeFileText(dir, BACKUP_NAME, goodText);
  } catch (e) {} // a failed backup must never block the real change
}

// Read the index, let mutate(papers) change it, and write it back if anything changed.
// Returns whatever mutate returns.
async function updateIndex(dir, mutate) {
  return withIndexLock(async () => {
    const text = await readFileText(dir, INDEX_NAME);
    if (text === null) await refuseMissingIndex(dir);
    const papers = text === null ? {} : parseIndexText(text);
    const before = JSON.stringify(papers);
    const result = await mutate(papers);
    if (JSON.stringify(papers) !== before) {
      if (text !== null) await refreshBackup(dir, text);
      await writeFileText(dir, INDEX_NAME, serializeIndex(papers));
    }
    return result;
  });
}

const touch = (entry) => {
  entry.modified = new Date().toISOString(); // used to decide which side wins when two copies are merged
};

// ---- Repairing an unreadable index ----
// Replace the unreadable index.json with the backup. The unreadable file is kept as index.damaged.json.
async function restoreIndexBackup(dir) {
  return withIndexLock(async () => {
    const backup = await readFileText(dir, BACKUP_NAME);
    if (backup === null) throw new Error(tr("backup.none"));
    const papers = parseIndexText(backup);
    const current = await readFileText(dir, INDEX_NAME);
    if (current !== null) await writeFileText(dir, DAMAGED_NAME, current);
    await writeFileText(dir, INDEX_NAME, serializeIndex(papers));
    return Object.keys(papers).length;
  });
}

// Replace the unreadable index.json with an empty one (tags are lost; the PDFs are not touched).
async function resetIndex(dir) {
  return withIndexLock(async () => {
    const current = await readFileText(dir, INDEX_NAME);
    if (current !== null) await writeFileText(dir, DAMAGED_NAME, current);
    await writeFileText(dir, INDEX_NAME, serializeIndex({}));
  });
}

async function hasBackup(dir) {
  return (await readFileText(dir, BACKUP_NAME)) !== null;
}

// ---- Merging sync conflict copies ----
// Cloud services create files like "index (conflicted copy 2026-10-08).json", "index (1).json" or
// "index.sync-conflict-....json" when two computers changed index.json at the same time; some tools append to the whole
// name instead ("index.json.conflict2"). index.json.bak is Papurr's own backup and is not a copy.
function isConflictCopyName(name) {
  if (/^index\.json\..*conflict/i.test(name)) return true;
  return /^index.+\.json$/i.test(name) && name.toLowerCase() !== DAMAGED_NAME;
}

// Names of the conflict copies that are in the folder now (merged ones are deleted, so these are the ones left).
async function findConflictCopies(dir) {
  const names = [];
  for await (const [name, handle] of dir.entries()) if (handle.kind === "file" && isConflictCopyName(name)) names.push(name);
  return names;
}

// Combine two entries for the same paper: the more recently modified one wins field by field,
// but saved files (versions, journal) from both sides are kept.
function mergeEntries(a, b) {
  const stamp = (e) => e.modified || e.added || "";
  const [older, newer] = stamp(a) <= stamp(b) ? [a, b] : [b, a];
  const merged = { ...older, ...newer, versions: { ...older.versions, ...newer.versions } };
  const journal = newer.journal || older.journal;
  if (journal) merged.journal = journal;
  else delete merged.journal;
  if (newer.tags) merged.tags = newer.tags;
  else delete merged.tags; // the newer side removed all tags: keep it that way
  return merged;
}

function mergePapers(into, other) {
  for (const [id, entry] of Object.entries(other)) into[id] = into[id] ? mergeEntries(into[id], entry) : entry;
}

// Merge every readable conflict copy of the index into index.json and delete the merged copies.
// Returns how many copies were merged.
async function mergeConflictCopies(dir) {
  return withIndexLock(async () => {
    const names = await findConflictCopies(dir);
    if (!names.length) return 0;

    const text = await readFileText(dir, INDEX_NAME);
    const papers = text === null ? {} : parseIndexText(text);
    const merged = [];
    for (const name of names) {
      try {
        mergePapers(papers, parseIndexText(await readFileText(dir, name)));
        merged.push(name);
      } catch (e) {} // not an index file: leave it alone
    }
    if (!merged.length) return 0;
    if (text !== null) await refreshBackup(dir, text);
    await writeFileText(dir, INDEX_NAME, serializeIndex(papers));
    for (const name of merged) await dir.removeEntry(name); // only after the merged index is safely written
    return merged.length;
  });
}

// Version keys sorted oldest to newest (v2 < v10; unversioned first).
function sortedVersions(entry) {
  const num = (v) => (v === UNVERSIONED ? 0 : parseInt(v.slice(1), 10));
  return Object.keys(entry.versions).sort((a, b) => num(a) - num(b));
}

// ---- Per-computer data: when each paper was last opened ----
// Kept in the browser, not in index.json: it differs between computers, and writing it into the
// shared index would make every open a change that has to be synced (and can conflict).
async function markOpened(id) {
  try {
    const { opened = {} } = await chrome.storage.local.get("opened");
    opened[id] = new Date().toISOString();
    await chrome.storage.local.set({ opened });
  } catch (e) {} // not essential: never block opening the paper
}

async function getOpenedMap() {
  const { opened = {} } = await chrome.storage.local.get("opened");
  return opened;
}

// ---- "Today's arXiv": the arXiv categories the user follows ----
// Categories offered as buttons in Settings (any other category can be typed in).
const ARXIV_PRESETS = ["hep-th", "hep-ph", "hep-ex", "hep-lat", "gr-qc", "astro-ph", "astro-ph.CO", "astro-ph.HE", "astro-ph.GA", "astro-ph.SR", "astro-ph.EP", "astro-ph.IM", "cond-mat", "quant-ph", "math-ph", "nucl-th", "nucl-ex", "physics", "math", "cs", "stat"];
const ARXIV_ARCHIVES_WITH_SUBJECTS = ["astro-ph", "cond-mat", "physics", "math", "cs", "stat", "q-bio", "q-fin", "nlin", "eess", "econ"]; // "math" means math.* (but not math-ph)
const isArxivCategory = (c) => /^[a-z]+(?:-[a-z]+)*(?:\.[A-Za-z]+(?:-[A-Za-z]+)*)?$/.test(c);

async function getArxivCategories() {
  const { arxivCategories } = await chrome.storage.local.get("arxivCategories");
  return Array.isArray(arxivCategories) ? arxivCategories.filter(isArxivCategory) : [];
}

// The arXiv API query for the latest papers of the given categories (cross-lists included).
function arxivListingUrl(categories, start, count) {
  const terms = categories.map((c) => "cat:" + c + (ARXIV_ARCHIVES_WITH_SUBJECTS.includes(c) ? ".*" : ""));
  return "https://export.arxiv.org/api/query?search_query=" + terms.map(encodeURIComponent).join("+OR+") +
    "&sortBy=submittedDate&sortOrder=descending&start=" + start + "&max_results=" + count;
}

// arXiv's feed of the latest announcement of the given categories. It lists exactly what arXiv announced: new submissions,
// cross-lists and replacements, as on arXiv's "new" pages. rss.arxiv.org is arXiv's feed address (covered by its API terms);
// export.arxiv.org serves the same feed and is asked only when the first one fails: arXiv limits each address on its own
// ("Rate exceeded." from export.arxiv.org while rss.arxiv.org answered, author, 2026-12-04).
const ARXIV_FEED_BASES = ["https://rss.arxiv.org/rss/", "https://export.arxiv.org/rss/"];
const arxivFeedUrl = (categories, base = ARXIV_FEED_BASES[0]) => base + categories.map(encodeURIComponent).join("+");
// The feed's text, from the first address that gives one; else the last failure (it says what the API, on the same
// server as the second address, would answer now).
async function arxivFeedText(categories) {
  let failure = null;
  for (const base of ARXIV_FEED_BASES) {
    try {
      const res = await arxivApiFetch(arxivFeedUrl(categories, base));
      if (!res.ok) throw arxivError(res);
      const text = await res.text();
      if (!/<rss[\s>]/.test(text)) throw new Error(tr("arxiv.badanswer")); // (a web page, or nothing: not an empty list)
      return text;
    } catch (e) {
      failure = e;
    }
  }
  throw failure;
}

// The API query for given arXiv ids (the feed has no submission times; the API gives the same fields as the listing).
const arxivIdListUrl = (ids) => "https://export.arxiv.org/api/query?id_list=" + ids.map(encodeURIComponent).join(",") + "&max_results=" + ids.length;

// Read the feed: { date: "YYYY-MM-DD" of the announcement (or ""), items: [{ id, type, version, title, abstract,
// categories, authors, authorCount }] } with type "new", "cross", "replace" or "replace-cross". The feed carries
// everything Today's arXiv shows except the submission time, so the API is not needed for the latest announcement.
// The date "YYYY-MM-DD" in a feed's pubDate ("Thu, 15 Oct 2026 00:00:00 -0400"), or "".
function arxivFeedDate(pub) {
  const m = /(\d{1,2}) (\w{3}) (\d{4})/.exec(pub || "");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return m && months.includes(m[2]) ? m[3] + "-" + String(months.indexOf(m[2]) + 1).padStart(2, "0") + "-" + m[1].padStart(2, "0") : "";
}

// How many papers a feed announces (new submissions and cross-lists, each paper once, as Today's arXiv lists them) and its
// date, read from the text without a DOM (the background service worker has none): { date, count }.
function countArxivAnnouncement(xmlText) {
  const text = String(xmlText);
  const first = text.indexOf("<item>");
  const head = first < 0 ? text : text.slice(0, first);
  const ids = new Set();
  for (const item of first < 0 ? [] : text.slice(first).split("<item>").slice(1)) {
    const id = /<link>\s*[^<]*?abs\/(.+?)(?:v\d+)?\s*<\/link>/.exec(item);
    const type = /<arxiv:announce_type>\s*([\w-]+)\s*<\/arxiv:announce_type>/.exec(item);
    if (id && type && (type[1] === "new" || type[1] === "cross")) ids.add(id[1]);
  }
  return { date: arxivFeedDate((/<pubDate>([^<]*)<\/pubDate>/.exec(head) || [])[1]), count: ids.size };
}

function parseArxivFeed(xmlText) {
  const xml = new DOMParser().parseFromString(xmlText, "application/xml");
  const date = arxivFeedDate((xml.querySelector("channel > pubDate") || {}).textContent);
  const items = [];
  for (const item of xml.querySelectorAll("item")) {
    const id = /abs\/(.+?)(?:v\d+)?$/.exec(((item.querySelector("link") || {}).textContent || "").trim());
    const type = ((item.getElementsByTagName("arxiv:announce_type")[0] || {}).textContent || "").trim();
    if (!id || !type) continue;
    const text = (sel) => ((item.querySelector(sel) || {}).textContent || "").replace(/\s+/g, " ").trim();
    const description = text("description");
    const version = /^arXiv:\S+?(v\d+)\b/.exec(description);
    const creators = [...item.getElementsByTagName("dc:creator")].map((c) => c.textContent).join(", ");
    const authors = creators.split(/\s*,\s*/).map((a) => a.trim()).filter(Boolean);
    items.push({ id: id[1], type, version: version ? version[1] : null, title: text("title"),
      abstract: /Abstract:/.test(description) ? description.replace(/^[\s\S]*?Abstract:\s*/, "") : "", categories: [...item.querySelectorAll("category")].map((c) => c.textContent.trim()),
      authors: authors.slice(0, 6), names: authors.slice(0, 100), authorCount: authors.length });
  }
  return { date, items };
}

// Read an arXiv API answer into a list of { id, version, title, authors, authorCount, abstract, published, categories, primary }.
function parseArxivListing(xmlText) {
  const xml = new DOMParser().parseFromString(xmlText, "application/xml");
  const papers = [];
  for (const entry of xml.querySelectorAll("entry")) {
    const idMatch = /abs\/(.+?)(?:v(\d+))?$/.exec((entry.querySelector("id") || {}).textContent || "");
    const title = ((entry.querySelector("title") || {}).textContent || "").replace(/\s+/g, " ").trim();
    if (!idMatch || title === "Error") continue;
    const names = [...entry.querySelectorAll("author > name")].map((n) => n.textContent.trim());
    const primary = entry.getElementsByTagName("arxiv:primary_category")[0];
    papers.push({
      id: idMatch[1],
      version: idMatch[2] ? "v" + idMatch[2] : null,
      title,
      authors: names.slice(0, 6),
      names: names.slice(0, 100),
      authorCount: names.length,
      abstract: ((entry.querySelector("summary") || {}).textContent || "").replace(/\s+/g, " ").trim(),
      published: ((entry.querySelector("published") || {}).textContent || "").trim(),
      categories: [...entry.querySelectorAll("category")].map((c) => c.getAttribute("term")),
      primary: primary ? primary.getAttribute("term") : "",
    });
  }
  return papers;
}

// The API query for the papers of the given categories submitted between two moments (ms): one announcement day,
// reconstructed from submission times (see earlierAnnouncement in today.js).
function arxivSubmittedUrl(categories, fromMs, toMs, start, count) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-T:]/g, "").slice(0, 12); // YYYYMMDDHHMM (GMT)
  const terms = categories.map((c) => "cat:" + c + (ARXIV_ARCHIVES_WITH_SUBJECTS.includes(c) ? ".*" : ""));
  return "https://export.arxiv.org/api/query?search_query=" + encodeURIComponent("(" + terms.join(" OR ") + ") AND submittedDate:[" + stamp(fromMs) + " TO " + stamp(toMs - 60000) + "]").replace(/%20/g, "+") +
    "&sortBy=submittedDate&sortOrder=descending&start=" + start + "&max_results=" + count;
}

// The site's name in the request log ("export.arxiv.org", "rss.arxiv.org").
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch (e) {
    return "arxiv";
  }
};

// An error for a failed arXiv request; 429 / 503 mean that arXiv asks to slow down for a while.
// arXiv's API terms: at most one request every three seconds, and one connection at a time, for the whole of Papurr
// (every page and tab together). A lock shared by all pages gives "one at a time"; the time of the last request is kept
// in the browser's storage, so a request from another tab waits too. Every call to export.arxiv.org goes through here.
const ARXIV_API_GAP_MS = 3000;
function arxivPause(ms) {
  return wait(ms);
}
async function arxivApiFetch(url) {
  const go = async () => {
    let last = 0;
    try {
      last = Number((await chrome.storage.local.get("arxivLastRequest")).arxivLastRequest) || 0;
    } catch (e) {}
    const gap = Math.min(last + ARXIV_API_GAP_MS - Date.now(), ARXIV_API_GAP_MS); // (a clock set back cannot make it wait long)
    if (gap > 0) await arxivPause(gap);
    try {
      await chrome.storage.local.set({ arxivLastRequest: Date.now() });
    } catch (e) {}
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller && setTimeout(() => controller.abort(), 60000); // (a stuck connection must not block every later request)
    try {
      const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
      // (arXiv answers "Rate exceeded." with 403 when it is asked too often from this network: a request to slow down,
      // not a refusal of the connection)
      if (res.status === 403) {
        let body = "";
        try {
          body = await res.clone().text();
        } catch (e) {} // (the answer is still the refusal it was)
        res.rateLimited = /rate exceeded/i.test(body);
      }
      noteRequest(hostOf(url), res.rateLimited ? "403 rate exceeded" : res.status);
      return res;
    } catch (e) {
      const timedOut = !!(e && e.name === "AbortError");
      noteRequest(hostOf(url), timedOut ? "timeout" : "network");
      const failure = new Error(tr(timedOut ? "net.timeout" : "net.network", { host: "arXiv" }));
      failure.unreachable = true; // (nothing came back: asking the same site again at once would only repeat it)
      throw failure;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  if (typeof navigator === "undefined" || !navigator.locks) return go();
  return navigator.locks.request("papurr-arxiv-api", go);
}

// `answer`: the response (or only its status number).
function arxivError(answer) {
  const status = typeof answer === "object" && answer ? answer.status : answer;
  const limited = !!(answer && answer.rateLimited);
  const e = new Error(limited ? tr("arxiv.busy", { status: "Rate exceeded" }) : failureText("arXiv", status) || tr("arxiv.reqfail", { status }));
  e.status = Number(status);
  e.rateLimited = limited;
  return e;
}

// What is known about a refused or failed request, in plain words (null: nothing more to say than the number).
// 429 / 503: the site asks to slow down; 403: the site refuses this connection (Papurr cannot change that); 5xx: its own problem.
function failureText(host, status) {
  const code = Number(status);
  if (code === 429 || (code === 503 && host === "arXiv")) return tr(host === "arXiv" ? "arxiv.busy" : "prof.err.ratelimit", { status });
  if (code === 403) return tr("net.refused", { host, status });
  if (code >= 500) return tr("net.server", { host, status });
  return null;
}

// "Where does it stop?": from the user's side outwards. Chrome itself cannot tell the computer's network from the router or the
// provider (no ping, no DNS), so these are the steps it can see: the browser's own online flag, a site that is not arXiv
// (INSPIRE), arXiv's web site, arXiv's API. The answer is a verdict key and the lines of what was seen.
async function probe(url, ms = 8000) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller && setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, controller ? { signal: controller.signal, cache: "no-store" } : { cache: "no-store" });
    return String(res.status);
  } catch (e) {
    return e && e.name === "AbortError" ? "timeout" : "network";
  } finally {
    if (timer) clearTimeout(timer);
  }
}
const probeReached = (r) => /^\d+$/.test(r);
function connectionVerdict(r) {
  const ok = (x) => /^2/.test(x || "");
  if (r.online === false) return "net.v.offline";
  if (!probeReached(r.inspire) && !probeReached(r.arxiv)) return "net.v.nointernet";
  if (!probeReached(r.arxiv)) return "net.v.arxivunreach";
  if (!probeReached(r.api)) return "net.v.apiunreach";
  if (r.api === "403" && !r.limited) return "net.v.refused";
  if (r.api === "403") return "net.v.busy"; // ("Rate exceeded.": asked too often from this network)
  if (r.api === "429" || r.api === "503") return "net.v.busy";
  if (Number(r.api) >= 500) return "net.v.server";
  return ok(r.api) ? "net.v.ok" : "net.v.other";
}
async function checkConnection() {
  const r = { online: typeof navigator === "undefined" ? undefined : navigator.onLine };
  r.inspire = await probe("https://inspirehep.net/api/literature?size=1&fields=control_number");
  r.arxiv = await probe("https://arxiv.org/robots.txt");
  try {
    const res = await arxivApiFetch("https://export.arxiv.org/api/query?search_query=cat:hep-th&max_results=1");
    r.api = String(res.status);
    r.limited = !!res.rateLimited;
  } catch (e) {
    r.api = /(time|did not answer|時間内|及时)/i.test(e.message) ? "timeout" : "network";
  }
  const show = (v) => (probeReached(v) ? v : tr(v === "timeout" ? "net.s.timeout" : "net.s.network"));
  const lines = [
    tr("net.s.online") + ": " + (r.online === false ? tr("net.s.network") : "OK"),
    "INSPIRE: " + show(r.inspire),
    "arXiv: " + show(r.arxiv),
    "arXiv API: " + show(r.api),
  ];
  return { r, verdict: connectionVerdict(r), lines };
}

// The last requests to arXiv and INSPIRE (time, site, status), kept on this computer only, for Settings → "Report a problem".
// No address, no paper: the site's name and the answer's number (or "network" / "timeout"). Failing to keep it harms nothing.
const NET_LOG_MAX = 40;
async function noteRequest(host, what) {
  try {
    const { netLog } = await chrome.storage.local.get("netLog");
    const list = (Array.isArray(netLog) ? netLog : []).concat({ at: new Date().toISOString().slice(0, 19) + "Z", host, what: String(what) });
    await chrome.storage.local.set({ netLog: list.slice(-NET_LOG_MAX) });
  } catch (e) {}
}

// ---- Whether PDF links are handled by the extension at all (the on/off switch) ----
async function isCaptureEnabled() {
  const { captureEnabled } = await chrome.storage.local.get("captureEnabled");
  return captureEnabled !== false;
}

// ---- arXiv metadata ----
// Read one <entry> of an arXiv API answer.
function parseArxivEntry(entry) {
  const title = entry.querySelector("title").textContent.replace(/\s+/g, " ").trim();
  const names = [...entry.querySelectorAll("author > name")].map((n) => n.textContent.trim());
  const doi = entry.getElementsByTagName("arxiv:doi")[0];
  const idMatch = /abs\/(.+?)(?:v(\d+))?$/.exec(entry.querySelector("id").textContent.trim());
  return {
    id: idMatch ? idMatch[1] : null,
    meta: {
      title,
      authors: names.slice(0, MAX_AUTHORS),
      authorCount: names.length,
      doi: doi ? doi.textContent.trim().toLowerCase() : "",
      latestVersion: idMatch && idMatch[2] ? "v" + idMatch[2] : null,
    },
  };
}

// The same fields as parseArxivEntry, read from the answer's text: the background script (a service worker) has no DOMParser.
function parseArxivMetaText(text) {
  const entry = /<entry>([\s\S]*?)<\/entry>/.exec(text);
  if (!entry) throw new Error("no entry");
  const body = entry[1];
  const decode = (t) => t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()];
  });
  const first = (name) => {
    const m = new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">").exec(body);
    return m ? decode(m[1]) : "";
  };
  const names = [...body.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => decode(m[1]).trim());
  const idMatch = /abs\/(.+?)(?:v(\d+))?$/.exec(first("id").trim());
  return {
    title: first("title").replace(/\s+/g, " ").trim(),
    authors: names.slice(0, MAX_AUTHORS),
    authorCount: names.length,
    doi: first("arxiv:doi").trim().toLowerCase(),
    latestVersion: idMatch && idMatch[2] ? "v" + idMatch[2] : null,
  };
}

async function fetchMetadata(id) {
  try {
    const res = await arxivApiFetch("https://export.arxiv.org/api/query?id_list=" + encodeURIComponent(id));
    const text = await res.text();
    if (typeof DOMParser === "undefined") return parseArxivMetaText(text);
    const xml = new DOMParser().parseFromString(text, "application/xml");
    return parseArxivEntry(xml.querySelector("entry")).meta;
  } catch (e) {
    return { title: "", authors: [], authorCount: 0, doi: "", latestVersion: null };
  }
}

// Metadata for many arXiv IDs with one request (arXiv allows up to a few hundred; we use batches of 50).
// Returns a Map from arXiv ID to metadata. Throws if the request fails.
async function fetchMetadataBatch(ids) {
  const url = "https://export.arxiv.org/api/query?max_results=" + ids.length + "&id_list=" + ids.map(encodeURIComponent).join(",");
  const res = await arxivApiFetch(url);
  if (!res.ok) throw arxivError(res);
  const xml = new DOMParser().parseFromString(await res.text(), "application/xml");
  // (arXiv answers every asked ID, with an "Error" entry for unknown ones: a page without any entry, or no feed at all,
  // is an overloaded or refusing server, and counts as a failed request so that the user is told to try again)
  if (!xml.querySelector("feed") || (ids.length && !xml.querySelector("entry"))) throw arxivError(res);
  const found = new Map();
  for (const entry of xml.querySelectorAll("entry")) {
    const { id, meta } = parseArxivEntry(entry);
    if (id && meta.title !== "Error") found.set(id, meta);
  }
  return found;
}

// Guess the arXiv ID and version from a file name such as 2301.12345v2.pdf or hep-th_9901001v1.pdf.
// Returns { id, version } (version is null if the name has none), or null if unrecognized.
function parseFileName(name) {
  let m = /^(?:arXiv-)?(\d{4}\.\d{4,5})(v\d+)?(?:_.*)?\.pdf$/.exec(name);
  if (m) return { id: m[1], version: m[2] || null };
  m = /^([a-z-]+(?:\.[A-Za-z]{2})?)_(\d{7})(v\d+)?\.pdf$/.exec(name);
  return m ? { id: m[1] + "/" + m[2], version: m[3] || null } : null;
}

// ---- File names of journal PDFs ----
function shortHash(text) {
  let h = 0x811c9dc5;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// A safe file name for a DOI: no characters that some systems forbid, and short enough for all of them.
function journalFileName(doi) {
  let base = doi.replace(/[\\/:*?"<>|\s\x00-\x1f]+/g, "_").replace(/[. ]+$/, "");
  if (base.length > 100) base = base.slice(0, 90) + "-" + shortHash(doi);
  return base + ".pdf";
}

// ---- Notes: one Markdown file per paper in the papers folder ----
// The file belongs to the user. Papurr owns only the blocks between its markers
//   <!-- papurr:<name> key=value ... -->
//   ...
//   <!-- /papurr:<name> -->
// ("head": title and links; "reason": why the paper was recommended; "summary") and never changes the text outside
// them (the user's own notes). It always re-reads the file right before writing (cloud sync, external editors).
const NOTE_BLOCKS = ["head", "abstract", "reason", "summary"]; // Papurr's blocks in the order they are written ("abstract": a translated abstract)
// A reason or summary is kept per language: one block per name and language (`lang=ja`), keyed "reason@ja" in parseNote.
// (A block without `lang`, written before languages were kept, is keyed by its name alone: "an earlier version".)
const noteBlockKey = (name, lang) => (lang ? name + "@" + lang : name);
const noteBlockName = (key) => key.split("@")[0];
const noteBlockLang = (key) => key.split("@")[1] || "";

// The languages the AI can write in (code: [name for the prompt, name in that language]).
const AI_OUTPUT_LANGUAGES = {
  en: ["English", "English"], ja: ["Japanese", "日本語"], zh: ["Simplified Chinese", "简体中文"], ko: ["Korean", "한국어"],
  de: ["German", "Deutsch"], fr: ["French", "Français"], es: ["Spanish", "Español"], it: ["Italian", "Italiano"],
  pt: ["Portuguese", "Português"], ru: ["Russian", "Русский"],
};
// A sentence on the style of a language, for the prompts that ask for text (one for all: summary, reason, translation).
// Japanese is always written in the polite form (author's decision).
const AI_LANGUAGE_STYLE = { ja: "Write in the polite style (です・ます調) throughout; never in the plain style (だ・である調 or 常体)." };
const languageStyleLines = (lang) => (AI_LANGUAGE_STYLE[lang] ? ["- " + AI_LANGUAGE_STYLE[lang]] : []);
// The language chosen in Settings (`outputLang`), or else the interface language.
const aiOutputLang = (settings) => (AI_OUTPUT_LANGUAGES[settings && settings.outputLang] ? settings.outputLang : typeof currentLang !== "undefined" && AI_OUTPUT_LANGUAGES[currentLang] ? currentLang : "en");
const languageLabel = (code) => (AI_OUTPUT_LANGUAGES[code] ? AI_OUTPUT_LANGUAGES[code][1] : code || tr("note.lang.earlier"));
const NOTES_HEADING = /^##[ \t]+(Notes|メモ)[ \t]*$/; // the heading of the user's section (written in the UI language)

// The note file of a paper: "2301.12345.md" (old-style IDs: "/" -> "_"), or a DOI-based name for journal-only papers.
function noteFileName(key, entry) {
  if (key.startsWith("doi:")) return journalFileName((entry && entry.doi) || key.slice(4)).replace(/\.pdf$/, ".md");
  if (key.startsWith("ads:")) return bibcodeFileName(key.slice(4)).replace(/\.pdf$/, ".md");
  return key.replace(/[\\/:*?"<>|\s]+/g, "_") + ".md";
}

// The arXiv ID of a note named after it ("2301.12345.md", "hep-th_9901001.md"), or null.
function noteNameToId(name) {
  let m = /^(\d{4}\.\d{4,5})\.md$/.exec(name);
  if (m) return m[1];
  m = /^([a-z-]+(?:\.[A-Za-z]{2})?)_(\d{7})\.md$/.exec(name);
  return m ? m[1] + "/" + m[2] : null;
}

// Read a note into { blocks: { name: { attrs, body } }, user: "the user's text" }. A marker without its end marker, or a
// second block of the same name, is left as user text: Papurr never takes text it is not sure is its own.
function parseNote(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = {}, user = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^<!-- papurr:([a-z]+)((?:[ \t]+[\w-]+=\S*)*)[ \t]*-->$/.exec(lines[i].trim());
    const attrs = {};
    if (m) for (const [, k, v] of m[2].matchAll(/([\w-]+)=(\S*)/g)) attrs[k] = v;
    const key = m && noteBlockKey(m[1], attrs.lang);
    const end = m && !blocks[key] ? lines.findIndex((l, j) => j > i && l.trim() === "<!-- /papurr:" + m[1] + " -->") : -1;
    if (end < 0) {
      user.push(lines[i]);
      continue;
    }
    blocks[key] = { attrs, body: lines.slice(i + 1, end).join("\n") };
    i = end;
  }
  return { blocks, user: user.join("\n").replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/, "") };
}

// The text of a note: Papurr's blocks first (in a fixed order), then the user's text.
function buildNote(note) {
  const value = (v) => String(v).replace(/[^\w.:+\/@-]/g, "_"); // (no spaces, no "-->")
  const rank = (key) => (NOTE_BLOCKS.includes(noteBlockName(key)) ? NOTE_BLOCKS.indexOf(noteBlockName(key)) : NOTE_BLOCKS.length);
  const keys = Object.keys(note.blocks).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  const block = (key) => {
    const b = note.blocks[key];
    const name = noteBlockName(key), lang = noteBlockLang(key);
    const attrs = Object.entries({ ...(b.attrs || {}), ...(lang ? { lang } : {}) }).map(([k, v]) => " " + k + "=" + value(v)).join("");
    return ["<!-- papurr:" + name + attrs + " -->", ...(b.body ? [b.body.replace(/\s+$/, "")] : []), "<!-- /papurr:" + name + " -->"].join("\n");
  };
  // The head first, then the sections in the order the user chose (noteOrder), each block of a section in all its languages.
  const parts = keys.filter((k) => noteBlockName(k) === "head").map(block);
  for (const section of noteOrder(note)) {
    if (section === "notes") {
      if (note.user) parts.push(note.user);
    } else parts.push(...keys.filter((k) => noteBlockName(k) === section).map(block));
  }
  return parts.join("\n\n") + "\n";
}

// The order of a note's sections: the user's own notes ("notes") and Papurr's sections, as chosen on the note page
// (kept in the head block as order=a+b+c); anything not named there follows in the usual order (Papurr's sections first,
// then the user's notes; block names from a newer Papurr after the known ones).
function noteOrder(note) {
  const present = [...new Set(Object.keys(note.blocks).map(noteBlockName))].filter((n) => n !== "head");
  const usual = [...NOTE_BLOCKS.filter((n) => n !== "head" && present.includes(n)), ...present.filter((n) => !NOTE_BLOCKS.includes(n)).sort(), "notes"];
  const head = note.blocks.head;
  const chosen = ((head && head.attrs && head.attrs.order) || "").split("+").filter((n) => usual.includes(n));
  return [...new Set([...chosen, ...usual])];
}

// The user's section without its "## Notes" heading, and the section with new text under the same heading.
function noteUserBody(user) {
  const lines = (user || "").split("\n");
  return NOTES_HEADING.test(lines[0]) ? lines.slice(1).join("\n").replace(/^(?:[ \t]*\n)+/, "") : user || "";
}
function withNoteBody(user, body) {
  const first = (user || "").split("\n")[0];
  const heading = NOTES_HEADING.test(first) ? first : "## " + tr("note.heading");
  body = body.replace(/\s+$/, "");
  return body ? heading + "\n\n" + body : heading;
}

// The head block: title, authors and links, so the file explains itself when opened outside Papurr.
function noteHead(key, entry) {
  const names = (entry.authors || []).join(", ") + (entry.authorCount > (entry.authors || []).length ? ", et al." : "");
  const kind = paperKind(key);
  const link = kind === "doi" ? "[DOI:" + entry.doi + "](https://doi.org/" + entry.doi + ")" : kind === "ads" ? "[ADS:" + key.slice(4) + "](" + adsAbstractUrl(key.slice(4)) + ")" : "[arXiv:" + key + "](https://arxiv.org/abs/" + key + ")";
  return "# " + (entry.title || key) + "\n\n" + [names, link].filter(Boolean).join(" · ");
}

const newNote = (key, entry) => ({ blocks: { head: { attrs: {}, body: noteHead(key, entry) } }, user: withNoteBody("", "") });

// Two notes of the same paper (e.g. one made while it was journal-only, one made on another computer under its arXiv
// name): the user's texts are both kept, and of Papurr's blocks the newer one wins.
function mergeNotes(a, b) {
  const blocks = { ...a.blocks };
  for (const [name, block] of Object.entries(b.blocks)) {
    if (name === "head" && blocks.head) continue;
    if (!blocks[name] || (block.attrs.date || "") > (blocks[name].attrs.date || "")) blocks[name] = block;
  }
  const ua = noteUserBody(a.user).trim(), ub = noteUserBody(b.user).trim();
  const body = !ub || ua.includes(ub) ? ua : !ua || ub.includes(ua) ? ub : ua + "\n\n" + ub;
  return { blocks, user: withNoteBody(a.user || b.user, body) };
}

const withNoteLock = (fn) => withLock("papurr-notes", fn);

// Change a note: `change(note)` gets the note as it is in the file right now and changes it; written only if it changed.
// Returns the new text, or null if the file does not exist (then nothing is written).
async function editNote(dir, name, change) {
  return withNoteLock(async () => {
    const text = await readFileText(dir, name);
    if (text === null) return null;
    const note = parseNote(text);
    await change(note);
    const out = buildNote(note);
    if (out !== text) await writeFileText(dir, name, out);
    return out;
  });
}

// Conflict copies of a note made by cloud services when two computers changed it at the same time: "X (conflicted copy
// ...).md" (Dropbox), "X (1).md" (Google Drive), "X 2.md" (iCloud), "X.sync-conflict-....md" (Syncthing), "X-Name.md"
// (OneDrive). Papurr does not merge them (they hold the user's own text); the note page points them out.
function noteConflictCopies(name, files) {
  const base = name.replace(/\.md$/i, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("^" + base + "(?: \\(.*\\)| \\d+|\\.sync-conflict-[^.]*|-[^.]+)\\.md$", "i");
  return files.filter((f) => f !== name && re.test(f)).sort();
}

// Make sure the paper `key` has a note file and that the index knows it. Returns the file name, or null if the paper
// is not in the library. (Order of locks: the index, then the notes; never the other way round.)
async function ensureNote(dir, key) {
  return updateIndex(dir, async (papers) => {
    const entry = papers[key];
    if (!entry) return null;
    const name = entry.note || noteFileName(key, entry);
    await withNoteLock(async () => {
      if ((await readFileText(dir, name)) === null) await writeFileText(dir, name, buildNote(newNote(key, entry)));
    });
    if (entry.note !== name) {
      entry.note = name;
      touch(entry);
    }
    return name;
  });
}

// Move a note to another name (a journal-only paper became an arXiv paper). If the target exists, the two are merged.
// Returns the name that holds the note afterwards (the old one if moving failed: nothing is ever lost), or null if neither exists.
async function moveNote(dir, from, to, key, entry) {
  if (from === to) return to;
  return withNoteLock(async () => {
    const [fromText, toText] = [await readFileText(dir, from), await readFileText(dir, to)];
    if (fromText === null) return toText === null ? null : to;
    const note = toText === null ? parseNote(fromText) : mergeNotes(parseNote(toText), parseNote(fromText));
    note.blocks.head = { attrs: {}, body: noteHead(key, entry) };
    try {
      await writeFileText(dir, to, buildNote(note));
    } catch (e) {
      return from;
    }
    try {
      await dir.removeEntry(from); // only after the note was written under its new name
    } catch (e) {}
    return to;
  });
}

// A journal-only entry ("doi:<doi>", saved earlier) belongs to the arXiv entry `key`: take over its journal PDF, tags
// and note, and remove it. Called inside updateIndex.
async function absorbDoiEntry(dir, papers, key, doi) {
  const doiKey = doi && "doi:" + doi;
  const from = doiKey && papers[doiKey], entry = papers[key];
  if (!from || !entry || doiKey === key) return;
  if (from.journal && !entry.journal) entry.journal = from.journal;
  if (from.tags) entry.tags = [...new Set([...(entry.tags || []), ...from.tags])];
  delete papers[doiKey];
  if (from.note) {
    const name = await moveNote(dir, from.note, entry.note || noteFileName(key, entry), key, entry);
    if (name) entry.note = name;
  }
  touch(entry);
}

// ---- Papers known only by their ADS bibcode (old scanned articles, often without a DOI) ----
// Key "ads:<bibcode>" (a third kind, next to arXiv IDs and "doi:<doi>"); the PDF is recorded like a journal version
// (entry.journal), so opening, deleting and "Show in folder" work as for journal papers. Not a schema change: an older
// Papurr shows such a paper oddly (as an arXiv number) but keeps it.
// A bibcode has 19 characters: year, journal (5), volume (4), section (1), page (4), first author's initial,
// e.g. 1984ApJ...279..499F, 1970A&A.....5...84Z, 1971MNRAS.152...75H.
const BIBCODE = "\\d{4}[A-Za-z&][A-Za-z&.]{4}[.\\d]{4}[A-Za-z.][.\\d]{4}[A-Z.]";
const isBibcode = (text) => new RegExp("^" + BIBCODE + "$").test(text || "");
const paperKind = (key) => (key.startsWith("doi:") ? "doi" : key.startsWith("ads:") ? "ads" : "arxiv");
const isArxivKey = (key) => paperKind(key) === "arxiv";
const bibcodeFileName = (bibcode) => bibcode.replace(/[\\/:*?"<>|\s]+/g, "_") + ".pdf";
const bibcodeJournal = (bibcode) => ({ name: bibcode.slice(4, 9).replace(/\.+$/, ""), year: Number(bibcode.slice(0, 4)) });
// Title, authors and DOI of a bibcode's paper, from Crossref (ADS itself does not answer programs without a key):
// searched by journal (ISSN), year, volume and page, and accepted only if volume, first page and the first author's
// initial all match the bibcode. Returns null if Crossref has no such paper (common for very old volumes).
const BIBCODE_ISSNS = {
  ApJ: ["0004-637X", "2041-8205"], ApJS: ["0067-0049"], AJ: ["0004-6256"], MNRAS: ["0035-8711"], "A&A": ["0004-6361"],
  PASP: ["0004-6280"], ARA_A: ["0066-4146"], PhRv: ["0031-899X"], PhRvL: ["0031-9007"], PhRvD: ["0556-2821", "1550-7998", "2470-0010"],
  NuPhB: ["0550-3213"], PhLB: ["0370-2693"], Natur: ["0028-0836"], Sci: ["0036-8075"], CQGra: ["0264-9381"], JCAP: ["1475-7516"],
  JHEP: ["1029-8479"], GReGr: ["0001-7701"], RvMP: ["0034-6861"], CMaPh: ["0010-3616"], AnPhy: ["0003-4916"], PhR: ["0370-1573"],
  PThPh: ["0033-068X"],
};
function parseBibcode(bibcode) {
  const strip = (s) => s.replace(/\./g, "");
  return { year: Number(bibcode.slice(0, 4)), journal: strip(bibcode.slice(4, 9)), volume: strip(bibcode.slice(9, 13)).replace(/^0+/, ""),
    section: bibcode[13] === "." ? "" : bibcode[13], page: strip(bibcode.slice(14, 18)).replace(/^0+/, ""), initial: bibcode[18] === "." ? "" : bibcode[18] };
}
function crossrefMatchesBibcode(work, b) {
  const first = String(work.page || "").split(/[-–]/)[0].trim();
  const pageOk = !!b.page && (first === b.page || (b.section && /[A-Z]/.test(b.section) && first === b.section + b.page) ||
    (b.section && /[a-z]/.test(b.section) && /^\d+$/.test(first) && first.endsWith(b.page.padStart(4, "0"))));
  const family = String(((work.author || [])[0] || {}).family || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return String(work.volume || "") === b.volume && pageOk && (!b.initial || family.toUpperCase().startsWith(b.initial));
}
async function fetchBibcodeMetadata(bibcode) {
  const b = parseBibcode(bibcode);
  const issns = BIBCODE_ISSNS[b.journal.replace("&", "_")] || BIBCODE_ISSNS[b.journal];
  const filter = ["from-pub-date:" + b.year, "until-pub-date:" + b.year, ...(issns || []).map((i) => "issn:" + i)].join(",");
  const query = (issns ? "" : b.journal + " ") + b.volume + " " + (b.section && /[A-Z]/.test(b.section) ? b.section : "") + b.page;
  const res = await fetchTimed("https://api.crossref.org/works?rows=20&select=DOI,title,volume,page,author,container-title&filter=" + encodeURIComponent(filter) + "&query.bibliographic=" + encodeURIComponent(query));
  if (!res.ok) throw new Error("Crossref: HTTP " + res.status);
  const work = ((await res.json()).message.items || []).find((w) => crossrefMatchesBibcode(w, b));
  if (!work) return null;
  const names = (work.author || []).map((a) => [a.given, a.family].filter(Boolean).join(" "));
  return { title: ((work.title || [""])[0] || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(), authors: names.slice(0, MAX_AUTHORS),
    authorCount: names.length, doi: work.DOI || "", journalName: (work["container-title"] || [""])[0] || "" };
}
const adsAbstractUrl = (bibcode) => "https://ui.adsabs.harvard.edu/abs/" + encodeURIComponent(bibcode) + "/abstract";
// What a paper is called in the list: "arXiv:…", "DOI:…" or "ADS:…".
const paperLabel = (key, entry) => ({ doi: "DOI:" + ((entry && entry.doi) || key.slice(4)), ads: "ADS:" + key.slice(4), arxiv: "arXiv:" + key })[paperKind(key)];

const PAGE_BATCH = 50; // arXiv IDs per metadata request
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const listFiles = async (dir) => {
  const names = [];
  for await (const [name, handle] of dir.entries()) if (handle.kind === "file") names.push(name);
  return names;
};

const entryFiles = (entry) => [...Object.values(entry.versions), ...(entry.journal ? [entry.journal.file] : []), ...(entry.note ? [entry.note] : [])];
const hasPdf = (entry) => Object.keys(entry.versions).length > 0 || !!entry.journal;

// Bring index.json in line with the folder:
//  - drop entries whose files are gone (asks first if many are missing, e.g. a cloud folder still syncing),
//  - add arXiv PDFs that are not in the index yet (only those whose name carries a version; see import.js for the rest),
//    and notes named after an arXiv ID ("2301.12345.md"); an entry with only a note is kept,
//  - fill in titles that are still empty because an earlier lookup failed (ADS papers: from Crossref, see fetchBibcodeMetadata).
// Options: report(text) shows progress, confirmRemoval(count, total) -> boolean, isCancelled() -> boolean.
async function rebuildIndex(dir, { report = () => {}, confirmRemoval = () => true, isCancelled = () => false } = {}) {
  await mergeConflictCopies(dir);

  // 1. Look at what is there and decide what has to be looked up online.
  const files = await listFiles(dir);
  const present = new Set(files);
  const snapshot = await readIndex(dir);
  const known = new Set(Object.values(snapshot).flatMap(entryFiles));
  const lookupIds = new Set();
  for (const name of files) {
    const parsed = known.has(name) ? null : parseFileName(name);
    if (parsed && parsed.version && !snapshot[parsed.id]) lookupIds.add(parsed.id); // (names without a version are left to the import: it can read the version from the PDF)
    const noteId = known.has(name) ? null : noteNameToId(name);
    if (noteId && !snapshot[noteId]) lookupIds.add(noteId);
  }
  for (const [id, entry] of Object.entries(snapshot)) if (!entry.title && isArxivKey(id)) lookupIds.add(id);
  const emptyDois = Object.entries(snapshot).filter(([id, e]) => !e.title && id.startsWith("doi:") && e.doi).map(([id, e]) => e.doi);
  const emptyBibcodes = Object.keys(snapshot).filter((id) => !snapshot[id].title && id.startsWith("ads:")).map((id) => id.slice(4));

  const missing = Object.values(snapshot).reduce((n, e) => n + entryFiles(e).filter((f) => !present.has(f)).length, 0);
  const totalFiles = Object.values(snapshot).reduce((n, e) => n + entryFiles(e).length, 0);
  let removeMissing = true;
  if (missing > 3 && missing > totalFiles * 0.1) removeMissing = await confirmRemoval(missing, totalFiles);

  // 2. Ask arXiv (in batches, politely) and Crossref.
  const metaById = new Map();
  const attempted = new Set();
  const ids = [...lookupIds];
  let failedBatches = 0;
  for (let i = 0; i < ids.length && !isCancelled(); i += PAGE_BATCH) {
    report(tr("rebuild.reading", { a: Math.min(i + PAGE_BATCH, ids.length), b: ids.length }));
    const batch = ids.slice(i, i + PAGE_BATCH);
    try {
      for (const [id, meta] of await fetchMetadataBatch(batch)) metaById.set(id, meta);
      batch.forEach((id) => attempted.add(id));
    } catch (e) {
      failedBatches++;
    }
  }
  const metaByDoi = new Map();
  for (const doi of emptyDois) {
    if (isCancelled()) break;
    try {
      metaByDoi.set(doi, await fetchJournalMetadata(doi));
    } catch (e) {}
    await wait(1000);
  }
  const metaByBibcode = new Map();
  for (const bibcode of emptyBibcodes) {
    if (isCancelled()) break;
    try {
      const meta = await fetchBibcodeMetadata(bibcode);
      if (meta) metaByBibcode.set(bibcode, meta);
    } catch (e) {}
    await wait(1000);
  }

  // 3. Apply the result to the current index (which may have changed in the meantime).
  const result = await updateIndex(dir, async (papers) => {
    const nowPresent = new Set(await listFiles(dir));
    let added = 0, removed = 0, refreshed = 0;

    if (removeMissing) {
      for (const [id, entry] of Object.entries(papers)) {
        let changed = false;
        for (const [version, file] of Object.entries(entry.versions)) {
          if (!nowPresent.has(file)) {
            delete entry.versions[version];
            removed++;
            changed = true;
          }
        }
        if (entry.journal && !nowPresent.has(entry.journal.file)) {
          delete entry.journal;
          removed++;
          changed = true;
        }
        if (entry.note && !nowPresent.has(entry.note)) {
          delete entry.note;
          removed++;
          changed = true;
        }
        if (!hasPdf(entry) && !entry.note) delete papers[id];
        else if (changed) touch(entry);
      }
    }

    const knownNow = new Set(Object.values(papers).flatMap(entryFiles));
    for (const name of nowPresent) {
      if (knownNow.has(name)) continue;
      const noteId = noteNameToId(name);
      if (noteId) {
        let entry = papers[noteId];
        if (entry && entry.note) continue; // (the paper's note has another name, e.g. made before it was linked to arXiv)
        if (!entry) {
          if (!attempted.has(noteId)) continue;
          const { latestVersion, ...meta } = metaById.get(noteId) || { title: "", authors: [], authorCount: 0, doi: "" };
          const now = new Date().toISOString();
          entry = papers[noteId] = { ...meta, added: now, modified: now, versions: {} };
        }
        entry.note = name;
        touch(entry);
        added++;
        continue;
      }
      const parsed = parseFileName(name);
      if (!parsed || !parsed.version) continue;
      let entry = papers[parsed.id];
      if (!entry) {
        if (!attempted.has(parsed.id)) continue; // lookup was cancelled or failed: it will be picked up next time
        const { latestVersion, ...meta } = metaById.get(parsed.id) || { title: "", authors: [], authorCount: 0, doi: "" };
        const now = new Date().toISOString();
        entry = papers[parsed.id] = { ...meta, added: now, modified: now, versions: {} };
      }
      entry.versions[parsed.version] = name;
      touch(entry);
      added++;
    }

    for (const [id, entry] of Object.entries(papers)) {
      if (entry.title) continue;
      const found = id.startsWith("doi:") ? metaByDoi.get(entry.doi) : id.startsWith("ads:") ? metaByBibcode.get(id.slice(4)) : isArxivKey(id) ? metaById.get(id) : null;
      if (found && found.title) {
        entry.title = found.title;
        entry.authors = found.authors;
        entry.authorCount = found.authorCount;
        if (!entry.doi && found.doi) entry.doi = found.doi;
        touch(entry);
        refreshed++;
      }
    }
    return { added, removed, refreshed, total: Object.keys(papers).length };
  });
  return { ...result, failedBatches, cancelled: isCancelled() };
}

// Sort key that orders arXiv IDs by submission month and then by serial number.
// New style "2301.12345" -> "202301" + serial; old style "hep-th/9901001" -> "199901" + serial.
function arxivSortKey(id) {
  let m = /^(\d{2})(\d{2})\.(\d+)$/.exec(id);
  if (m) return "20" + m[1] + m[2] + m[3].padStart(7, "0");
  m = /\/(\d{2})(\d{2})(\d{3})$/.exec(id);
  if (m) return (+m[1] >= 90 ? "19" : "20") + m[1] + m[2] + m[3].padStart(7, "0");
  return id;
}

// ---- Journal versions ----
// Title, authors, journal name and year of a DOI, from Crossref (covers almost every DOI).
async function fetchJournalMetadata(doi) {
  const res = await fetchTimed("https://api.crossref.org/works/" + encodeURIComponent(doi));
  if (!res.ok) throw new Error(tr("crossref.none", { doi, status: res.status }));
  const work = (await res.json()).message;
  const names = (work.author || []).map((a) => [a.given, a.family].filter(Boolean).join(" "));
  const issued = work.issued && work.issued["date-parts"] && work.issued["date-parts"][0];
  return {
    title: ((work.title || [""])[0] || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
    authors: names.slice(0, MAX_AUTHORS),
    authorCount: names.length,
    journalName: (work["container-title"] || [""])[0] || "",
    year: issued && issued[0] ? issued[0] : null,
  };
}

// The arXiv ID belonging to a DOI: ask INSPIRE first, then OpenAlex. Returns null if neither knows one.
async function findArxivIdForDoi(doi) {
  try {
    const res = await fetchTimed("https://inspirehep.net/api/doi/" + doi + "?fields=arxiv_eprints", undefined, { startMs: 30000 });
    if (res.ok) {
      const eprints = (await res.json()).metadata.arxiv_eprints;
      if (eprints && eprints[0]) return eprints[0].value;
    }
  } catch (e) {}
  try {
    const res = await fetchTimed("https://api.openalex.org/works/doi:" + doi, undefined, { startMs: 30000 });
    if (res.ok) {
      const m = /arxiv\.org\/(?:abs|pdf)\/([^"?#]+?)(?:v\d+)?(?:\.pdf)?["?#]/i.exec(await res.text());
      if (m) return m[1];
    }
  } catch (e) {}
  return null;
}

// The link that starts a full-text summary: it only opens the paper's note page (in the same tab), which shows the
// estimate first.
function summaryLink(id, version) {
  const a = document.createElement("a");
  a.className = "mini";
  a.href = "note.html?id=" + encodeURIComponent(id) + (version ? "&v=" + version : "") + "&summarize=1";
  a.textContent = tr("summary.start");
  a.title = tr("summary.start.tip");
  return a;
}

// ---- Formulas ----
// A formula typeset with KaTeX (bundled in vendor/katex; pages that show notes load it) or, when the page has no KaTeX
// or KaTeX cannot read the formula, its LaTeX text. `tex` is without the $ signs.
function mathElement(tex, display, tag) {
  const el = document.createElement(tag || (display ? "div" : "span"));
  el.className = "math" + (display ? " display" : "");
  if (typeof katex !== "undefined") {
    try {
      katex.render(tex, el, { displayMode: !!display, throwOnError: true, strict: "ignore", trust: false });
      el.title = tex;
      return el;
    } catch (e) {} // (not something KaTeX can read: shown as text)
  }
  el.textContent = display ? "$$" + tex + "$$" : "$" + tex + "$";
  return el;
}

// Plain text with $...$ and $$...$$ formulas, as nodes (the text itself is never read as HTML).
function textWithMath(text) {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of String(text).matchAll(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g)) {
    frag.append(text.slice(last, m.index));
    frag.append(m[1] !== undefined ? mathElement(m[1], true, "span") : mathElement(m[2], false));
    last = m.index + m[0].length;
  }
  frag.append(text.slice(last));
  return frag;
}

// ---- Showing a paper in the library tab ----
// Pages talk to an open library tab on the BroadcastChannel "papurr": { type: "added" | "show", id }. The library answers
// { type: "shown", id }, comes to the front and highlights the paper. Returns true if a library tab answered within 1 s.
// ("added" also tells Today's arXiv that the paper is now saved.)
async function askLibraryToShow(id, type = "show") {
  if (typeof BroadcastChannel !== "function") return false;
  const channel = new BroadcastChannel("papurr");
  const answered = new Promise((resolve) => {
    channel.onmessage = (e) => e.data && e.data.type === "shown" && e.data.id === id && resolve(true);
    setTimeout(() => resolve(false), 1000);
  });
  channel.postMessage({ type, id });
  const shown = await answered;
  channel.close();
  return shown;
}

// ---- Opening papers: in a Chrome tab, or in an external PDF app via the native helper ----
const NATIVE_HOST = "com.paper_folder_manager.opener";

async function getOpenSettings() {
  const { openMode, viewer } = await chrome.storage.local.get(["openMode", "viewer"]);
  return { openMode: openMode || "chrome", viewer: viewer || "" };
}

// The marker file lets the helper find the papers folder on disk by itself.
async function ensureMarker(dir) {
  const handle = await dir.getFileHandle(".paper-folder-id", { create: true });
  let token = (await (await handle.getFile()).text()).trim();
  if (!token) {
    token = crypto.randomUUID();
    const writable = await handle.createWritable();
    await writable.write(token);
    await writable.close();
  }
  return token;
}

// Send a request about one file of the papers folder to the helper. Throws with a readable message on failure.
async function askHelper(dir, action, fileName, extra = {}) {
  const token = await ensureMarker(dir);
  let reply;
  try {
    reply = await askNative({ action, token, file: fileName, ...extra });
  } catch (e) {
    throw new Error(tr("helper.unreachable", { msg: e.message }));
  }
  if (!reply || !reply.ok) throw new Error((reply && reply.error) || tr("helper.noanswer"));
}

// Open a file of the papers folder in the external app.
const openExternally = (dir, fileName, viewer) => askHelper(dir, "open", fileName, { viewer });

// Show a file of the papers folder in the system's file manager (Finder on a Mac).
const revealInFolder = (dir, fileName) => askHelper(dir, "reveal", fileName);

// ---- How many announcement days of Today's arXiv are kept (Settings) ----
const TODAY_DAY_CHOICES = [5, 10, 20];
async function getTodayDays() {
  const { todayDays } = await chrome.storage.local.get("todayDays");
  return TODAY_DAY_CHOICES.includes(todayDays) ? todayDays : TODAY_DAY_CHOICES[0];
}
// The kept lists (`todayHistory`) with only the newest `days` of each choice of categories.
function trimAnnouncements(history, days) {
  const seen = {};
  return [...history].sort((a, b) => b.date.localeCompare(a.date)).filter((h) => {
    const key = [...(h.categories || [])].sort().join();
    return (seen[key] = (seen[key] || 0) + 1) <= days;
  });
}

// ---- Is there a newer Papurr? (Settings; off unless the user switches it on) ----
// Reads one public file, the manifest of the public repository, at most once a day, when the Library or Settings is
// opened. Nothing about the user is sent, nothing is installed; a failure is silent.
const UPDATE_URL = "https://raw.githubusercontent.com/atsuhisa-ota/papurr/HEAD/extension/manifest.json";
const UPDATE_EVERY_MS = 24 * 3600 * 1000;

// Is version `a` ("1.2.3") newer than `b`?
function newerVersion(a, b) {
  const parts = (v) => String(v).split(".").map((n) => Number(n) || 0);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// The newer version's number, or "" (switched off, up to date, or unknown).
async function checkForUpdate(now = Date.now()) {
  try {
    const { updateCheck, updateInfo } = await chrome.storage.local.get(["updateCheck", "updateInfo"]);
    if (!updateCheck) return "";
    let info = updateInfo || { at: 0, version: "" };
    if (!(now - info.at < UPDATE_EVERY_MS && now >= info.at)) {
      info = { at: now, version: info.version };
      await chrome.storage.local.set({ updateInfo: info }); // (before asking: a failing request is not repeated all day)
      try {
        const res = await fetchTimed(UPDATE_URL, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }, { startMs: 20000, totalMs: 30000 });
        const version = res.ok ? String(JSON.parse(await res.text()).version) : "";
        if (/^\d+(\.\d+){1,3}$/.test(version)) await chrome.storage.local.set({ updateInfo: (info = { at: now, version }) });
      } catch (e) {} // (what was known stays)
    }
    return info.version && newerVersion(info.version, chrome.runtime.getManifest().version) ? info.version : "";
  } catch (e) {
    return "";
  }
}

// Say it in `el` (hidden when there is nothing to say).
async function showUpdateNotice(el) {
  const version = await checkForUpdate();
  el.textContent = version ? tr("update.available", { version }) + " " : "";
  el.hidden = !version;
  if (!version) return;
  const link = document.createElement("a");
  link.href = "help.html#update";
  link.textContent = tr("update.how");
  el.append(link);
}

// ---- Reading what an AI answered (the helper already tries; this is the second net) ----
// The JSON value in an AI's answer, or null. Models sometimes wrap it in a code fence or a sentence, write a raw line break
// inside a string, or write a LaTeX backslash without doubling it (\gamma is not valid JSON; \frac and \beta are valid but
// mean a form feed and a backspace there). A backslash before a letter that starts a LaTeX command stays a backslash
// (not before "n": a line break is far more likely than \nu).
function parseLooseJson(text) {
  const t = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const candidates = [t];
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) candidates.push(t.slice(a, b + 1));
  const rawControls = (s) => { // line breaks and tabs written inside a string value
    let out = "", inString = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (inString && c === "\\") { out += c + (s[i + 1] || ""); i++; continue; }
      if (c === '"') inString = !inString;
      out += inString && c < " " ? (c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\t" ? "\\t" : "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) : c;
    }
    return out;
  };
  const broken = (v) => (typeof v === "string" ? /[\f\b]/.test(v) : v && typeof v === "object" ? Object.values(v).some(broken) : false);
  for (const c of candidates) {
    const fixed = rawControls(c).replace(/\\(?!["\\/bfnrtu])|\\(?=[bfrt][A-Za-z])/g, "\\\\");
    let first = null;
    try { first = JSON.parse(rawControls(c)); } catch (e) {}
    if (first !== null && !broken(first)) return first;
    try { return JSON.parse(fixed); } catch (e) { if (first !== null) return first; }
  }
  return null;
}

// An AI's text for a note: formulas between dollar signs, as the note view and KaTeX read them. Some models write
// \( ... \) and \[ ... \] although they were asked not to; a form feed or a backspace is a LaTeX command (\frac, \beta)
// that was read as a JSON escape.
function normalizeAiText(text) {
  return String(text)
    .replace(/\f/g, "\\f").replace(/\x08/g, "\\b")
    .replace(/\\\[([\s\S]+?)\\\]/g, (m, x) => "$$" + x.trim() + "$$")
    .replace(/\\\(([\s\S]+?)\\\)/g, (m, x) => "$" + x.trim() + "$");
}

// The text of one field of an answer that is JSON-like but cannot be parsed even leniently (e.g. a quotation mark inside the
// text that was not escaped): everything between `"key": "` and the last `"` before the closing brace. null if it does not
// look like that. (Without this the raw `{"summary": "..."}` would be shown as the text.)
function jsonLikeField(text, key) {
  const m = new RegExp('^\\s*(?:```(?:json)?\\s*)?\\{\\s*"' + key + '"\\s*:\\s*"([\\s\\S]*)"\\s*\\}\\s*(?:```)?\\s*$').exec(String(text));
  return m ? m[1].replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"').replace(/\\\\/g, "\\") : null;
}

// ---- arXiv's announcement clock (Today's arXiv, the ranking and the notification in background.js) ----
// arXiv announces at 20:00 US Eastern time on Sunday to Thursday; the announcement is dated the next weekday.
const ARXIV_DEADLINE_HOUR = 14; // US Eastern time

function arxivEastern(ms) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23", weekday: "short" }).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return { y: +parts.year, m: +parts.month, d: +parts.day, h: +parts.hour, weekday: parts.weekday };
}
const ANNOUNCE_HOUR = 20;
const FEED_MARGIN_MS = 30 * 60 * 1000;

// The moment of a given hour (US Eastern time) on a date "YYYY-MM-DD".
function easternMoment(date, hour) {
  const [y, m, d] = date.split("-").map(Number);
  for (const offset of [4, 5]) { // summer or winter time
    const t = Date.UTC(y, m - 1, d, hour + offset);
    if (arxivEastern(t).h === hour) return t;
  }
  return Date.UTC(y, m - 1, d, hour + 5);
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const isWeekday = (date) => ![0, 6].includes(new Date(date + "T12:00:00Z").getUTCDay());
const addDays = (date, n) => isoDay(Date.parse(date + "T12:00:00Z") + n * 86400000);
const nextWeekday = (date) => { let d = addDays(date, 1); while (!isWeekday(d)) d = addDays(d, 1); return d; };

// The announcement dated `date` (a weekday) is made at 20:00 Eastern time on the day before.
const announcedAt = (date) => easternMoment(addDays(date, -1), ANNOUNCE_HOUR);

// The date of the latest announcement that has been made by `now` (ms), by the clock: it needs no feed.
function lastAnnouncedDate(now) {
  const e = arxivEastern(now);
  const today = `${e.y}-${String(e.m).padStart(2, "0")}-${String(e.d).padStart(2, "0")}`;
  for (let k = 1; k >= -8; k--) {
    const date = addDays(today, k);
    if (isWeekday(date) && announcedAt(date) <= now) return date;
  }
  return today; // (not reached)
}

// The date a list of Today's arXiv is shown under: the date arXiv gave; else, for a list made from submission times (not
// yet announced), the next announcement; else the last one made. `at` is the time the list was MADE, never "now": an old
// list keeps its own date (a list made yesterday must not take today's date when it could not be updated).
const announcementLabel = (announced, at) =>
  (announced && announced.date) || (announced && announced.estimated ? nextWeekday(lastAnnouncedDate(at)) : lastAnnouncedDate(at));

// Papers read back from the browser's storage (the kept list, the kept days) or from arXiv: every field the page uses has
// the right kind, a paper without a number is dropped, a number counts once. A list kept by another version, or damaged,
// cannot then stop the page from drawing.
function sanitizePapers(list) {
  const text = (v) => (typeof v === "string" ? v : "");
  const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  const seen = new Set();
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    const paper = { ...p, title: text(p.title), abstract: text(p.abstract), authors: strings(p.authors), categories: strings(p.categories),
      primary: text(p.primary), published: text(p.published), authorCount: Number.isFinite(p.authorCount) ? p.authorCount : 0, version: typeof p.version === "string" ? p.version : null };
    if (p.names !== undefined) paper.names = strings(p.names);
    out.push(paper);
  }
  return out;
}

// The same set of paper numbers (the lists of two announcements never share a new paper).
function sameIdSet(a, b) {
  const x = new Set((a || []).map((p) => p.id));
  const y = new Set((b || []).map((p) => p.id));
  return x.size > 0 && x.size === y.size && [...x].every((id) => y.has(id));
}

// Kept days of the same categories whose list is the same as an earlier day's: only the earlier one is real.
function dropRepeatedDays(entries) {
  const firstOf = new Map();
  for (const h of entries.slice().sort((a, b) => a.date.localeCompare(b.date))) {
    const key = JSON.stringify(h.categories) + "|" + h.papers.map((p) => p.id).sort().join();
    if (h.papers.length && !firstOf.has(key)) firstOf.set(key, h);
  }
  return entries.filter((h) => !h.papers.length || firstOf.get(JSON.stringify(h.categories) + "|" + h.papers.map((p) => p.id).sort().join()) === h);
}

// ---- Settings shared by all computers (history 145) ----
// A few settings are also kept in the papers folder (`papurr-settings.json`, shared through the cloud sync like index.json): the
// arXiv categories followed, the days kept for Today's arXiv, the sites watched and the link icons. The browser's own storage
// stays the working copy (the pages read it at once, also when the folder cannot be read); each shared setting carries the
// time of its last change (`settingsAt`, here, and `at` in the file) and the newer one wins, setting by setting, when the two
// are compared (`syncShared`). Conflict copies of the sync ("papurr-settings (1).json") are read together. A file that cannot be
// read is never overwritten. Per-computer settings (language, viewer, AI, notification...) are not here.
const SHARED_FILE = "papurr-settings.json";
const SHARED_SCHEMA = 1;
const SHARED_KEYS = ["arxivCategories", "todayDays", "sites", "dbLinks"];
const isSharedCopyName = (name) => /^papurr-settings.+\.json$/i.test(name);

// One setting's value as it can be trusted (null: not usable).
function sharedValue(key, v) {
  const text = (x, n) => typeof x === "string" && x.length > 0 && x.length <= n;
  if (key === "arxivCategories") return Array.isArray(v) && v.length <= 200 && v.every((c) => text(c, 40) && isArxivCategory(c)) ? v : null;
  if (key === "todayDays") return TODAY_DAY_CHOICES.includes(v) ? v : null;
  if (key === "sites") return Array.isArray(v) && v.length <= 500 && v.every((h) => text(h, 200)) ? v : null;
  if (key === "dbLinks") return Array.isArray(v) && v.length <= 100 && v.every((l) => l && typeof l === "object" && text(l.host, 200) && text(l.template, 500) && /^https:\/\/.+\{id\}/.test(l.template)) ? JSON.parse(JSON.stringify(v)) : null;
  return null;
}

// { schema, items: { key: { v, at } | { d: true, at } } } (d: back to the built-in default)
function sanitizeShared(raw) {
  if (!raw || typeof raw !== "object" || raw.schema !== SHARED_SCHEMA || !raw.items || typeof raw.items !== "object") return null;
  const items = {};
  for (const key of SHARED_KEYS) {
    const e = raw.items[key];
    if (!e || typeof e !== "object" || typeof e.at !== "string") continue;
    const at = e.at.slice(0, 30);
    if (e.d === true) items[key] = { d: true, at };
    else if (sharedValue(key, e.v) !== null) items[key] = { v: sharedValue(key, e.v), at };
  }
  return { schema: SHARED_SCHEMA, items };
}

function mergeShared(a, b) {
  const items = { ...a.items };
  for (const [key, e] of Object.entries(b.items)) if (!items[key] || e.at > items[key].at) items[key] = e;
  return { schema: SHARED_SCHEMA, items };
}

// null: there is no such file; "unreadable": there is one that cannot be read (it is then never overwritten).
async function readSharedFile(dir, name) {
  let text;
  try {
    text = await (await (await dir.getFileHandle(name)).getFile()).text();
  } catch (e) {
    if (e.name === "NotFoundError") return null;
    throw e;
  }
  try {
    return sanitizeShared(JSON.parse(text)) || "unreadable";
  } catch (e) {
    return "unreadable";
  }
}

// What a comparison of the browser's copy with the file's does: { pull: {key: entry}, push: {key: entry} } (pure; tested).
function planShared(local, stamps, file, now) {
  const pull = {}, push = {};
  for (const key of SHARED_KEYS) {
    const mine = stamps[key] || "";
    const theirs = file.items[key];
    if (theirs && theirs.at > mine) pull[key] = theirs;
    else if (!theirs || theirs.at < mine) {
      const value = local[key] === undefined ? null : sharedValue(key, local[key]);
      if (value !== null) push[key] = { v: value, at: mine || now };
      else if (mine) push[key] = { d: true, at: mine }; // (set back to the default here)
    }
  }
  return { pull, push };
}

let sharedSyncing = null;
// Compare the browser's copy with the file in the papers folder, if the folder can be used without asking. Safe to call often.
function syncShared() {
  if (sharedSyncing) return sharedSyncing;
  const run = async () => {
    const dir = await loadDir();
    if (!dir || (await folderPermission(dir)) !== "granted") return { skipped: true }; // (limited in time: a folder that does not answer is not waited for)
    const main = await readSharedFile(dir, SHARED_FILE);
    if (main === "unreadable") return { unreadable: true };
    let file = main || { schema: SHARED_SCHEMA, items: {} };
    for (const name of (await listFiles(dir)).filter(isSharedCopyName)) {
      const copy = await readSharedFile(dir, name).catch(() => null);
      if (copy && copy !== "unreadable") file = mergeShared(file, copy);
    }
    const got = await chrome.storage.local.get([...SHARED_KEYS, "settingsAt"]);
    const stamps = { ...(got.settingsAt || {}) };
    const { pull, push } = planShared(got, stamps, file, new Date().toISOString());
    // (a setting changed while the folder was being read: this comparison is out of date, the next one will do)
    const now = await chrome.storage.local.get("settingsAt");
    if (JSON.stringify(now.settingsAt || {}) !== JSON.stringify(got.settingsAt || {})) return { skipped: true, changed: true };
    const set = {};
    const drop = [];
    for (const [key, e] of Object.entries(pull)) {
      stamps[key] = e.at;
      if (e.d) drop.push(key);
      else set[key] = e.v;
    }
    for (const [key, e] of Object.entries(push)) stamps[key] = e.at;
    if (Object.keys(pull).length || Object.keys(push).length) {
      await chrome.storage.local.set({ ...set, settingsAt: stamps });
      if (drop.length) await chrome.storage.local.remove(drop);
    }
    if (Object.keys(push).length) {
      const items = { ...file.items, ...push };
      const writable = await (await dir.getFileHandle(SHARED_FILE, { create: true })).createWritable();
      await writable.write(JSON.stringify({ schema: SHARED_SCHEMA, items }, null, 1));
      await writable.close();
    }
    return { pulled: Object.keys(pull), pushed: Object.keys(push) };
  };
  const guarded = () => run().catch(() => ({ failed: true })).finally(() => (sharedSyncing = null));
  sharedSyncing = typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("papurr-settings", guarded) : guarded();
  return sharedSyncing;
}

// Change shared settings (the only way: it stamps the time of the change), then pass the change on to the folder if it can be used.
async function setShared(items, remove = []) {
  const { settingsAt } = await chrome.storage.local.get("settingsAt");
  const stamps = { ...(settingsAt || {}) };
  const now = new Date().toISOString();
  for (const key of [...Object.keys(items), ...remove]) stamps[key] = now;
  await chrome.storage.local.set({ ...items, settingsAt: stamps });
  if (remove.length) await chrome.storage.local.remove(remove);
  syncShared();
}

// ---- How full the browser's storage for Papurr is (Settings shows it; the Today pages warn above 90%) ----
const STORAGE_WARN_RATIO = 0.9;
async function storageUsage() {
  try {
    const used = await chrome.storage.local.getBytesInUse(null);
    const quota = chrome.storage.local.QUOTA_BYTES || 10485760;
    return Number.isFinite(used) && quota > 0 ? { used, quota, ratio: used / quota } : null;
  } catch (e) {
    return null;
  }
}
const formatBytes = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
const storagePercent = (u) => Math.round(u.ratio * 100);

// The warning on a page that has an element for it: shown above 90%, hidden otherwise.
async function showStorageWarning(el) {
  if (!el) return;
  const u = await storageUsage();
  el.textContent = "";
  el.hidden = !(u && u.ratio > STORAGE_WARN_RATIO);
  if (el.hidden) return;
  el.append(tr("storage.warn", { pct: storagePercent(u), used: formatBytes(u.used), quota: formatBytes(u.quota) }) + " ");
  const link = document.createElement("a");
  link.href = "options.html";
  link.textContent = tr("lib.settings");
  el.append(link);
}

// ---- The AI results shared by all computers (history 148) ----
// Scores, reasons and translated abstracts cost AI quota to make: they are also kept in the papers folder (`papurr-ai-cache.json`,
// shared through the cloud sync) so that another computer need not ask again. The browser's storage stays the working copy;
// `syncAiCache()` merges the two (entry by entry, the newer `at` wins; entries older than AI_CACHE_DAYS are dropped) and writes
// what changed. Scores belong to the profile they were made with (`stamp`): when the two sides have different stamps, the side
// with the newest score is kept. Conflict copies ("papurr-ai-cache (1).json") are read together; a file that cannot be read is
// never overwritten. Nothing here asks the AI anything.
const AI_CACHE_FILE = "papurr-ai-cache.json";
const AI_CACHE_SCHEMA = 1;
const AI_CACHE_DAYS = 35; // (the longest any reader keeps an entry: see rankScoreDays)
const isAiCacheCopyName = (name) => /^papurr-ai-cache.+\.json$/i.test(name);
const emptyAiCache = () => ({ schema: AI_CACHE_SCHEMA, scores: { stamp: "", scores: {} }, reasons: {}, translations: {} });

function sanitizeAiCache(raw) {
  if (!raw || typeof raw !== "object") return null;
  const ok = (e, text) => e && typeof e === "object" && typeof e.at === "string" && Number.isFinite(Date.parse(e.at)) && (!text || (typeof e.text === "string" && e.text.length <= 30000));
  const out = emptyAiCache();
  const sc = raw.scores;
  if (sc && typeof sc === "object" && typeof sc.stamp === "string" && sc.scores && typeof sc.scores === "object") {
    out.scores.stamp = sc.stamp.slice(0, 200);
    for (const [id, e] of Object.entries(sc.scores)) if (ok(e) && Number.isFinite(e.s)) out.scores.scores[id] = { s: e.s, at: e.at, model: typeof e.model === "string" ? e.model : "" };
  }
  for (const key of ["reasons", "translations"]) {
    for (const [id, byLang] of Object.entries(raw[key] && typeof raw[key] === "object" ? raw[key] : {})) {
      for (const [lang, e] of Object.entries(byLang && typeof byLang === "object" ? byLang : {})) {
        if (ok(e, true)) (out[key][id] = out[key][id] || {})[lang] = { text: e.text, at: e.at, model: typeof e.model === "string" ? e.model : "" };
      }
    }
  }
  return out;
}

// Two sets of results as one (pure; tested).
function mergeAiCache(a, b, now = Date.now()) {
  const fresh = (e) => now - Date.parse(e.at) < AI_CACHE_DAYS * 86400000;
  const newest = (x, y) => (!x ? y : !y ? x : Date.parse(y.at) > Date.parse(x.at) ? y : x);
  const out = emptyAiCache();
  const stampAt = (c) => Math.max(0, ...Object.values(c.scores.scores).map((e) => Date.parse(e.at)));
  const same = a.scores.stamp === b.scores.stamp;
  const sides = same ? [a, b] : [stampAt(b) > stampAt(a) ? b : a];
  out.scores.stamp = sides[0].scores.stamp;
  for (const side of sides) for (const [id, e] of Object.entries(side.scores.scores)) out.scores.scores[id] = newest(out.scores.scores[id], e);
  for (const [id, e] of Object.entries(out.scores.scores)) if (!fresh(e)) delete out.scores.scores[id];
  for (const key of ["reasons", "translations"]) {
    for (const side of [a, b]) {
      for (const [id, byLang] of Object.entries(side[key])) for (const [lang, e] of Object.entries(byLang)) {
        if (!fresh(e)) continue;
        out[key][id] = out[key][id] || {};
        out[key][id][lang] = newest(out[key][id][lang], e);
      }
    }
  }
  return out;
}

async function readAiCacheFile(dir, name) {
  let text;
  try {
    text = await (await (await dir.getFileHandle(name)).getFile()).text();
  } catch (e) {
    if (e.name === "NotFoundError") return null;
    throw e;
  }
  try {
    return sanitizeAiCache(JSON.parse(text)) || "unreadable";
  } catch (e) {
    return "unreadable";
  }
}

let aiCacheSyncing = null;
// Merge the browser's results with the file in the papers folder, if the folder can be used without asking. Never throws.
function syncAiCache() {
  if (aiCacheSyncing) return aiCacheSyncing;
  const run = async () => {
    const dir = await loadDir();
    if (!dir || (await folderPermission(dir)) !== "granted") return { skipped: true }; // (limited in time: a folder that does not answer is not waited for)
    const main = await readAiCacheFile(dir, AI_CACHE_FILE);
    if (main === "unreadable") return { unreadable: true };
    let file = main || emptyAiCache();
    for (const name of (await listFiles(dir)).filter(isAiCacheCopyName)) {
      const copy = await readAiCacheFile(dir, name).catch(() => null);
      if (copy && copy !== "unreadable") file = mergeAiCache(file, copy);
    }
    const got = await chrome.storage.local.get(["aiScores", "aiReasons", "aiTranslations"]);
    const mine = sanitizeAiCache({ scores: got.aiScores, reasons: got.aiReasons, translations: got.aiTranslations }) || emptyAiCache();
    const merged = mergeAiCache(file, mine);
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const pushed = !same(merged, file) || !main;
    const pulled = !same(merged, mine);
    if (pulled) await chrome.storage.local.set({ aiScores: merged.scores, aiReasons: merged.reasons, aiTranslations: merged.translations });
    if (pushed && (Object.keys(merged.reasons).length || Object.keys(merged.translations).length || Object.keys(merged.scores.scores).length)) {
      const writable = await (await dir.getFileHandle(AI_CACHE_FILE, { create: true })).createWritable();
      await writable.write(JSON.stringify(merged));
      await writable.close();
    }
    return { pulled, pushed };
  };
  const guarded = () => run().catch(() => ({ failed: true })).finally(() => (aiCacheSyncing = null));
  aiCacheSyncing = typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("papurr-ai-cache", guarded) : guarded();
  return aiCacheSyncing;
}

// After a result has been kept: the file follows, once the saving has paused for a moment.
let aiCacheTimer = null;
function syncAiCacheSoon() {
  clearTimeout(aiCacheTimer);
  aiCacheTimer = setTimeout(() => syncAiCache(), 3000);
}

// "Add to library" from a list inside Papurr (INSPIRE results, a dropped link, the legacy Today): the background script saves the
// paper without a tab when the folder is usable without asking (history 150); otherwise, or when it cannot be reached, open.html
// does it in a tab, in front when a permission is needed. spec = { id, version, title, authors, n, show }: `title`... go along
// (if arXiv's API does not answer, the entry still gets them); `show`: the library comes to the front and shows the paper.
function saveUrl(spec, base = "") {
  return base + "open.html?id=" + encodeURIComponent(spec.id) + (spec.version ? "&v=" + encodeURIComponent(spec.version) : "") + "&save=1" + (spec.show ? "" : "&quiet=1") +
    (spec.title !== undefined ? "&title=" + encodeURIComponent(spec.title || "") + "&authors=" + encodeURIComponent(JSON.stringify(spec.authors || [])) + "&n=" + (spec.n || 0) : "");
}
async function saveInBackground(spec, granted) {
  try {
    const answer = await chrome.runtime.sendMessage({ type: "save-quiet", ...spec });
    if (answer && answer.ok) return;
  } catch (e) {}
  await chrome.tabs.create({ url: saveUrl(spec), active: !granted });
}
