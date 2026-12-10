// Show the papers recorded in index.json of the papers folder, with search.
const msgEl = document.getElementById("msg");
const grantBtn = document.getElementById("grant");
const grantHint = document.getElementById("grant-hint");
const listEl = document.getElementById("list");
const searchEl = document.getElementById("search");
const rebuildBtn = document.getElementById("rebuild");
const viewsEl = document.getElementById("views");
const tagListEl = document.getElementById("taglist");
const tagFilterEl = document.getElementById("tag-filter");
const chipsEl = document.getElementById("chips");
const countEl = document.getElementById("count");
const dropEl = document.getElementById("drop");
const recoveryEl = document.getElementById("recovery");
const syncNoteEl = document.getElementById("sync-note");
const cancelBtn = document.getElementById("cancel-rebuild");
const importBannerEl = document.getElementById("import-banner");
// The author's cat-and-ring mark (fixed markup), shown quietly when the library is empty.
const MARK_SVG = '<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path class="ring" d="M2.8 20.8 A14 5 -20 0 1 29.2 11.2" stroke-width="2.6"/><path class="head" d="M8.6 12 L9 3.5 L14.5 8 Z M23.4 12 L23 3.5 L17.5 8 Z" stroke-width="1.5" stroke-linejoin="round"/><circle class="head" cx="16" cy="16" r="9" stroke-width="0"/><path class="ring" d="M29.2 11.2 A14 5 -20 0 1 2.8 20.8" stroke-width="2.6"/></svg>';
const PAGE = 100; // papers drawn at first; "Show more" adds more
let limit = PAGE;
const selectedTags = new Set(); // tags currently used as a filter (a paper must have all of them)
let view = "all"; // which papers (the left column): a key of VIEWS
let sort = { key: "added", desc: true };
const selected = new Set(); // ids of the chosen rows
let cursor = null; // id of the row the keyboard is on
let anchor = null; // where a Shift-click selection starts
let shownList = []; // the papers drawn, in order
let dragIds = null; // rows being dragged onto a tag
let insideDrag = false; // a drag that started in this page (not something to add to the library)
const CHOSEN_KEY = "chosenVersions"; // id -> { v, newest }: the arXiv version to open (this computer only)
let chosenVersions = {};
const WIDTHS_KEY = "libraryWidths"; // the dragged widths of the author and title columns (this computer only)
let widths = {};
let follows = emptyFollows(); // authors followed (follows.js): the star beside an author's list
// Tags made with "New tag" that no paper has yet: kept in this browser until the first paper gets one (index.json
// holds tags only on papers).
const NEW_TAGS_KEY = "newTags";
let newTags = [];
let papers = [];
let currentDir = null;
let aiReady = false; // AI switched on and agreed to, on Mac/Linux: papers offer "Summarize the full text..."

async function readPapers(dir) {
  try {
    const settings = await getAiSettings();
    const os = await aiPlatform();
    aiReady = settings.enabled && aiConsentGiven(settings) && (os === "mac" || os === "linux");
  } catch (e) {
    aiReady = false;
  }
  const [index, opened] = await Promise.all([readIndex(dir), getOpenedMap()]);
  follows = await readFollows(dir).catch(() => emptyFollows()); // (the stars only)
  try {
    const kept = await chrome.storage.local.get([CHOSEN_KEY, NEW_TAGS_KEY]);
    chosenVersions = kept[CHOSEN_KEY] || {};
    newTags = (Array.isArray(kept[NEW_TAGS_KEY]) ? kept[NEW_TAGS_KEY] : []).filter((t) => typeof t === "string" && t);
  } catch (e) {}
  const list = Object.entries(index)
    .map(([id, entry]) => ({ ...entry, id, lastOpened: opened[id] || entry.lastOpened }))
    .filter((p) => hasPdf(p) || p.note) // (a paper may have only a note)
    .sort((a, b) => (b.added || "").localeCompare(a.added || "")); // newest first
  await loadNotes(dir, list);
  return list;
}

// ---- Notes ----
// What the list shows about a note (has a summary, ...) is kept in the browser by file name and modification time, so
// only notes that changed since the last visit are read again. Their full text is read only to search the notes.
const NOTE_CACHE = "noteInfo";
const noteTexts = new Map(); // file name -> { m: modification time, text }

async function noteFileOf(dir, name) {
  return (await dir.getFileHandle(name)).getFile();
}

const NOTE_STALLS_MAX = 3; // notes that did not answer in one visit before the others are not tried either (a cloud still downloading)
const noteWait = (promise) => answerWithin(promise, waitMs("note", 8000), tr("folder.stalled"));

async function loadNotes(dir, list) {
  const files = new Set((await listFiles(dir)).filter((n) => /\.md$/i.test(n)));
  let stalls = 0;
  let cache = {};
  try {
    cache = (await chrome.storage.local.get(NOTE_CACHE))[NOTE_CACHE] || {};
  } catch (e) {}
  const next = {};
  for (const p of list) {
    const name = p.note || noteFileName(p.id, p); // (also finds a note whose flag was lost, e.g. made on another computer)
    if (!files.has(name)) continue;
    const useKept = () => { // (what was known at the last visit, when the note cannot be read now)
      if (!cache[name]) return;
      next[name] = cache[name];
      p.noteFile = name;
      p.noteInfo = cache[name];
    };
    if (stalls >= NOTE_STALLS_MAX) {
      useKept();
      continue;
    }
    try {
      const file = await noteWait(noteFileOf(dir, name));
      let info = cache[name];
      if (!info || info.m !== file.lastModified) {
        const text = await noteWait(file.text());
        const note = parseNote(text);
        const has = (name) => Object.keys(note.blocks).some((k) => noteBlockName(k) === name); // (in any language)
        info = { m: file.lastModified, s: has("summary"), r: has("reason"), u: !!noteUserBody(note.user).trim() };
        noteTexts.set(name, { m: file.lastModified, text });
      }
      next[name] = info;
      p.noteFile = name;
      p.noteInfo = info;
    } catch (e) { // unreadable right now (e.g. still syncing): shown with what was known, or without its note
      if (e.name === "StalledError") stalls++;
      useKept();
    }
  }
  try {
    if (JSON.stringify(next) !== JSON.stringify(cache)) await chrome.storage.local.set({ [NOTE_CACHE]: next });
  } catch (e) {}
}

// The full text of every note, for searching in the notes (read again only if the file changed).
async function loadNoteTexts() {
  for (const p of papers) {
    if (!p.noteFile || (noteTexts.get(p.noteFile) || {}).m === p.noteInfo.m) continue;
    try {
      const file = await noteWait(noteFileOf(currentDir, p.noteFile));
      noteTexts.set(p.noteFile, { m: file.lastModified, text: await noteWait(file.text()) });
    } catch (e) {}
  }
}

const noteUrl = (p) => "note.html?id=" + encodeURIComponent(p.id);
// Notes open in this tab (author's choice); Back, or "Library" on the note page, returns here.
function openNote(p) {
  location.href = noteUrl(p);
}

const ICONS = { // 16x16 line drawings
  note: "M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3 M5.5 8h5 M5.5 10.5h5 M5.5 13h3",
  journal: "M8 4C6.5 2.9 4.2 2.6 1.5 3v9.5c2.7-.4 5 0 6.5 1.1 1.5-1.1 3.8-1.5 6.5-1.1V3C11.8 2.6 9.5 2.9 8 4zv9.5",
  folder: "M1.5 4a1 1 0 0 1 1-1h3.2l1.5 1.8h6.3a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z",
};

function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", ICONS[name]);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.3");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function iconButton(name, className, title, onclick) {
  const b = node("button", "row-icon " + className);
  b.title = title;
  b.setAttribute("aria-label", title);
  b.append(icon(name));
  b.onclick = onclick;
  return b;
}

// The note: bright when there is one (the tooltip says what it holds), faint when there is none yet.
function noteButton(p) {
  if (!p.noteInfo) return iconButton("note", "note-btn none", tr("paper.note.add") + " \u2014 " + tr("paper.note.add.tip"), () => openNote(p));
  const parts = [p.noteInfo.s && tr("note.part.summary"), p.noteInfo.r && tr("note.part.reason"), p.noteInfo.u && tr("note.part.notes")].filter(Boolean);
  return iconButton("note", "note-btn" + (p.noteInfo.s ? " sum" : ""), tr("paper.note.tip", { parts: parts.length ? parts.join(", ") : tr("note.part.empty") }), () => openNote(p));
}

function offIcon(name, title) {
  const off = node("span", "row-icon off");
  off.title = title;
  off.append(icon(name));
  return off;
}

function openUrl(id, version) {
  return "open.html?id=" + encodeURIComponent(id) + (version === UNVERSIONED ? "&local=1" : "&v=" + version);
}

const versionLabel = (v) => (v === UNVERSIONED ? "PDF" : v);

// The version the title opens: the one chosen here, until a newer one is saved; otherwise the newest.
function versionOf(p) {
  const versions = sortedVersions(p);
  const newest = versions[versions.length - 1];
  const c = chosenVersions[p.id];
  return c && c.newest === newest && versions.includes(c.v) ? c.v : newest;
}

async function chooseVersion(p, v) {
  const versions = sortedVersions(p);
  chosenVersions = { ...chosenVersions, [p.id]: { v, newest: versions[versions.length - 1] } };
  render();
  try {
    await chrome.storage.local.set({ [CHOSEN_KEY]: chosenVersions });
  } catch (e) {} // (kept for this visit only)
}

// Where the title leads: the chosen saved version; else the journal version; else get the PDF; else the note.
function titleTarget(p) {
  const versions = sortedVersions(p);
  if (versions.length && versionOf(p) !== versions[versions.length - 1]) return { href: openUrl(p.id, versionOf(p)), pdf: true };
  if (hasPdf(p)) return { href: "open.html?id=" + encodeURIComponent(p.id) + "&local=1", pdf: true };
  if (isArxivKey(p.id)) return { href: "open.html?id=" + encodeURIComponent(p.id), pdf: true, fetch: true };
  return { href: noteUrl(p), pdf: false };
}

// Links to the databases: one letter each, in fixed places (a place stays, dimmed, when there is no link).
const JOURNAL = "@journal"; // pseudo version name for the journal version in delete requests
let dbLinks = [];

const DOI_LINK = { name: "DOI", color: "#b7791f", letter: "D" };
const ADS_HOST = "ui.adsabs.harvard.edu";
const rowDbs = () => dbLinks.filter((l) => l.host !== "arxiv.org"); // (the arXiv number is the link to arXiv)
const dbLetter = (db) => (db.host === ADS_HOST ? "A" : String(db.label || db.name || "?").slice(0, 1).toUpperCase());

function dbHref(db, p) {
  if (p.remote && !p.arxiv) return db.host === "inspirehep.net" && p.recid ? "https://inspirehep.net/literature/" + p.recid : "";
  if (isArxivKey(p.id)) return db.template.replace("{id}", p.id);
  if (paperKind(p.id) === "ads" && db.host === ADS_HOST) return adsAbstractUrl(p.id.slice(4));
  return "";
}

function dbBadge(letter, color, name, href) {
  const el = node(href ? "a" : "span", "db" + (href ? "" : " off"), letter);
  if (href) {
    el.href = href;
    el.target = "_blank";
    el.style.background = color;
    el.title = tr("db.open", { name });
  } else el.title = tr("db.none", { name });
  return el;
}

function authorText(p) {
  const names = (p.authors || []).join(", ");
  return p.authorCount > (p.authors || []).length ? names + ", et al." : names;
}

// "Ann Smith" (arXiv, the index) and "Smith, Ann" (INSPIRE) both give "Smith".
const surname = (name) => (/collaboration/i.test(name) ? name : String(name).includes(",") ? String(name).split(",")[0].trim() : String(name).trim().split(/\s+/).pop());

// The value each order compares; empty values always go last.
const SORT_VALUES = {
  added: (p) => p.added || "",
  opened: (p) => p.lastOpened || "",
  title: (p) => (p.title || "").toLowerCase(),
  author: (p) => surname((p.authors || [])[0] || "").toLowerCase(),
  arxiv: (p) => arxivSortKey(p.id),
};
const DESCENDING_FIRST = ["added", "opened", "arxiv"];

function sortPapers(list) {
  const value = SORT_VALUES[sort.key];
  const dir = sort.desc ? -1 : 1;
  return list.sort((a, b) => {
    const x = value(a), y = value(b);
    if (x === y) return (b.added || "").localeCompare(a.added || ""); // tie: newest saved first
    if (!x) return 1;
    if (!y) return -1;
    return dir * x.localeCompare(y);
  });
}

// A click on a column name: that order; again: the other way round.
function setSort(key) {
  sort = sort.key === key ? { key, desc: !sort.desc } : { key, desc: DESCENDING_FIRST.includes(key) };
  saveSortSettings();
  refresh();
}

function loadSortSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem("sort") || "null");
    if (saved && SORT_VALUES[saved.key]) sort = { key: saved.key, desc: !!saved.desc };
  } catch (e) {}
}

// The search and the filters (search text, where to search, which papers, tags) are remembered too, on this
// computer only (like the sort order): the next visit starts where the last one ended.
function saveViewSettings() {
  try {
    localStorage.setItem("libraryView", JSON.stringify({ q: inLibrary() ? searchEl.value : libraryQuery, filter: view, tags: [...selectedTags] }));
  } catch (e) {}
}

function loadViewSettings() {
  try {
    const v = JSON.parse(localStorage.getItem("libraryView") || "null");
    if (!v || typeof v !== "object") return;
    if (typeof v.q === "string") searchEl.value = v.q;
    if (Object.prototype.hasOwnProperty.call(VIEWS, v.filter)) view = v.filter;
    if (Array.isArray(v.tags)) for (const t of v.tags) if (typeof t === "string" && t) selectedTags.add(t);
  } catch (e) {}
}

function saveSortSettings() {
  try {
    localStorage.setItem("sort", JSON.stringify(sort));
  } catch (e) {}
}

const sameTag = (a, b) => a.toLowerCase() === b.toLowerCase();
const dedupeTags = (tags) => tags.filter((t, i) => tags.findIndex((u) => sameTag(u, t)) === i);
const tagsOf = (p) => p.tags || [];

// Change the tags of some papers, saving index.json once. `change` receives the tags as they are in index.json right now
// (not the ones on screen, which may be out of date after a quick series of edits) and returns the new list.
async function editTags(ids, change) {
  const busy = startBusy(tr("busy.saving"));
  try {
    if ((await currentDir.requestPermission({ mode: "readwrite" })) !== "granted") {
      msgEl.textContent = tr("err.noaccess");
      return;
    }
    const saved = await updateIndex(currentDir, (index) => {
      const done = new Map();
      for (const id of ids) {
        const entry = index[id];
        if (!entry) continue;
        const tags = dedupeTags(change(entry.tags || []));
        if (tags.length) entry.tags = tags;
        else delete entry.tags;
        touch(entry);
        done.set(id, tags);
      }
      return done;
    });
    for (const p of papers) {
      if (!saved.has(p.id)) continue;
      if (saved.get(p.id).length) p.tags = saved.get(p.id);
      else delete p.tags;
    }
    render();
    if (saved.size < ids.length) msgEl.textContent = tr("tags.notinindex");
  } catch (e) {
    showError(e);
  } finally {
    endBusy(busy);
  }
}

const spelledTag = (text) => {
  const tag = text.trim().replace(/\s+/g, " ");
  // Reuse the spelling of an existing tag if there is one (e.g. "SUSY" vs "susy").
  return [...papers.flatMap(tagsOf), ...newTags].find((t) => sameTag(t, tag)) || tag;
};

function keepNewTags(list) {
  newTags = list;
  chrome.storage.local.set({ [NEW_TAGS_KEY]: list }).catch(() => {}); // (else kept for this visit only)
}

function addTag(ids, text) {
  const tag = spelledTag(text);
  if (tag && ids.length) editTags(ids, (tags) => (tags.some((t) => sameTag(t, tag)) ? tags : [...tags, tag]));
}

const removeTag = (ids, tag) => editTags(ids, (tags) => tags.filter((u) => u !== tag));

function tagCounts() {
  const counts = new Map();
  for (const p of papers) for (const t of tagsOf(p)) counts.set(t, (counts.get(t) || 0) + 1);
  const unused = newTags.filter((t) => ![...counts.keys()].some((u) => sameTag(u, t)));
  if (papers.length && unused.length !== newTags.length) keepNewTags(unused); // a paper has it now: index.json keeps it
  for (const t of unused) counts.set(t, 0);
  return counts;
}

// Most used first, then alphabetical.
const byUse = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]);

// ---- The left column: which papers, and the tags ----
const VIEWS = {
  all: ["filter.all", () => true],
  recent: ["lib.view.recent", (p) => !!p.lastOpened],
  note: ["filter.note", (p) => !!p.noteInfo],
  summary: ["filter.summary", (p) => !!(p.noteInfo && p.noteInfo.s)],
  mine: ["filter.mine", (p) => !!myPapers && (myPapers.ids.has(p.id) || (!!p.doi && myPapers.dois.has(p.doi.toLowerCase())))],
  untagged: ["lib.view.untagged", (p) => !tagsOf(p).length],
};

// A click on a view also goes back to the order of saving ("recently opened": of opening).
async function chooseView(key) {
  openLibraryPlace();
  const before = { view, sort };
  view = key;
  sort = { key: key === "recent" ? "opened" : "added", desc: true };
  saveSortSettings();
  document.body.classList.remove("side-open");
  if (key === "mine" && !myPapers) {
    try {
      await loadMyPapers();
    } catch (e) {
      ({ view, sort } = before); // (INSPIRE did not answer: the view stays as it was, not "My papers" with nothing to show)
      saveSortSettings();
      msgEl.textContent = tr("err.generic", { msg: e.message });
      return;
    }
  }
  refresh();
}

function toggleFilter(set, value) {
  openLibraryPlace(); // (filters are the library's)
  set.has(value) ? set.delete(value) : set.add(value);
  refresh();
}

const chosenIds = () => shownList.filter((p) => !p.remote && selected.has(p.id)).map((p) => p.id);

function dropTarget(el, drop) {
  el.ondragover = (e) => {
    if (!dragIds) return;
    e.preventDefault();
    el.classList.add("over");
  };
  el.ondragleave = () => el.classList.remove("over");
  el.ondrop = (e) => {
    if (!dragIds) return;
    e.preventDefault();
    el.classList.remove("over");
    const ids = dragIds;
    dragIds = null;
    drop(ids);
  };
}

function renderViews() {
  viewsEl.textContent = "";
  for (const [key, [label, test]] of Object.entries(VIEWS)) {
    const b = node("button", "side-item view" + (view === key && inLibrary() ? " on" : ""));
    b.dataset.view = key;
    b.append(node("span", "name", tr(label)), node("span", "n", key === "mine" && !myPapers ? "" : String(papers.filter(test).length)));
    b.onclick = () => chooseView(key);
    viewsEl.append(b);
  }
}

const TAG_FILTER_FROM = 12; // with more tags than this, a box to narrow the list appears

function renderTags() {
  const counts = tagCounts();
  for (const t of [...selectedTags]) if (!counts.has(t)) selectedTags.delete(t);
  const all = [...counts].sort(byUse);
  tagFilterEl.hidden = all.length <= TAG_FILTER_FROM;
  const find = tagFilterEl.hidden ? "" : tagFilterEl.value.trim().toLowerCase();
  const ids = chosenIds();
  const chosen = papers.filter((p) => ids.includes(p.id));
  tagListEl.textContent = "";
  for (const [tag, n] of all) {
    if (!selectedTags.has(tag) && !tag.toLowerCase().includes(find)) continue;
    const having = chosen.filter((p) => tagsOf(p).includes(tag)).length;
    const row = node("div", "side-item side-tag" + (selectedTags.has(tag) ? " on" : "") + (having ? " has" : ""));
    row.dataset.tag = tag;
    let mark = node("span", "hash", "#");
    if (chosen.length) {
      const every = having === chosen.length;
      mark = node("button", "tick" + (having ? " on" : ""), every ? "\u2713" : having ? "\u2212" : "");
      mark.title = tr(every ? "tags.tick.remove" : "tags.tick.add");
      mark.setAttribute("aria-label", mark.title);
      mark.onclick = () => (every ? removeTag(ids, tag) : addTag(ids, tag));
    }
    const name = node("button", "name", tag);
    name.title = tag;
    name.onclick = () => toggleFilter(selectedTags, tag);
    const rename = node("button", "tool rename", "\u270e");
    rename.title = tr("tag.rename");
    rename.onclick = () => renameTag(tag);
    const del = node("button", "tool delete", "\u00d7");
    del.title = tr("tag.delete");
    del.onclick = () => deleteTag(tag, n);
    row.append(mark, name, rename, del, node("span", "n", String(n)));
    dropTarget(row, (dragged) => addTag(dragged, tag));
    tagListEl.append(row);
  }
  const add = node("button", "side-item new-tag");
  add.append(node("span", "hash", "+"), node("span", "name", tr("tags.new")));
  const ask = (target) => {
    const input = prompt(target.length ? tr("tags.new.prompt", { n: target.length }) : tr("tags.new.prompt.empty"), "");
    if (!input || !input.trim()) return;
    if (target.length) return addTag(target, input);
    const tag = spelledTag(input);
    if (![...tagCounts().keys()].includes(tag)) keepNewTags([...newTags, tag]);
    renderTags();
  };
  add.onclick = () => ask(chosenIds());
  dropTarget(add, ask);
  tagListEl.append(add);
  const paste = node("button", "side-item from-list");
  paste.append(node("span", "hash", "\u2261"), node("span", "name", tr("readlist.button")));
  paste.onclick = openReadingList;
  tagListEl.append(paste);
}

// A star beside the name above an author's list: follow, so that Today's arXiv lists their new papers on top.
function followStar(name) {
  const on = followMatcher(follows)(name);
  const b = node("button", "chip-star" + (on ? " on" : ""), on ? "\u2605" : "\u2606");
  b.title = tr(on ? "follow.stop" : "follow.start") + " \u2014 " + name;
  b.setAttribute("aria-pressed", String(on));
  b.onclick = async () => {
    try {
      if ((await currentDir.requestPermission({ mode: "readwrite" })) !== "granted") return void (msgEl.textContent = tr("err.noaccess"));
      follows = await setFollow(currentDir, name, !on);
      b.replaceWith(followStar(name));
    } catch (e) {
      msgEl.textContent = tr("err.generic", { msg: e.message });
    }
  };
  return b;
}

// The filters set by clicking (tags) are shown in the search box, each with a cross.
function renderChips() {
  chipsEl.textContent = "";
  for (const value of selectedTags) {
    const chip = node("span", "fchip", tr("lib.chip.tag", { v: value }));
    const x = node("button", "chip-x", "\u00d7");
    x.title = tr("tags.clearfilter");
    x.onclick = () => toggleFilter(selectedTags, value);
    chip.append(x);
    chipsEl.append(chip);
  }
}

// Apply a change to the tag list of every paper at once and save index.json once.
async function updateAllTags(transform) {
  const busy = startBusy(tr("busy.saving"));
  try {
    if ((await currentDir.requestPermission({ mode: "readwrite" })) !== "granted") {
      msgEl.textContent = tr("err.noaccess");
      return;
    }
    await updateIndex(currentDir, (index) => {
      for (const entry of Object.values(index)) {
        if (!entry.tags) continue;
        const tags = dedupeTags(transform(entry.tags));
        if (JSON.stringify(tags) === JSON.stringify(entry.tags)) continue;
        if (tags.length) entry.tags = tags;
        else delete entry.tags;
        touch(entry);
      }
    });
    papers = await readPapers(currentDir);
    refresh();
  } catch (e) {
    showError(e);
  } finally {
    endBusy(busy);
  }
}

async function renameTag(oldTag) {
  const input = prompt(tr("tag.rename.prompt", { tag: oldTag }), oldTag);
  const name = input && input.trim().replace(/\s+/g, " ");
  if (!name || name === oldTag) return;
  // Reuse the spelling of an existing tag with the same name (ignoring case).
  const target = [...papers.flatMap(tagsOf), ...newTags].find((t) => t !== oldTag && sameTag(t, name)) || name;
  if (selectedTags.delete(oldTag)) selectedTags.add(target);
  saveViewSettings();
  if (newTags.includes(oldTag)) {
    keepNewTags(dedupeTags(newTags.map((t) => (t === oldTag ? target : t))));
    return render();
  }
  await updateAllTags((tags) => tags.map((t) => (t === oldTag ? target : t)));
}

async function deleteTag(tag, count) {
  if (newTags.includes(tag)) { // no paper has it: nothing to ask
    selectedTags.delete(tag);
    keepNewTags(newTags.filter((t) => t !== tag));
    return refresh();
  }
  if (!confirm(tr("tag.delete.confirm", { tag, n: count }))) return;
  selectedTags.delete(tag);
  saveViewSettings();
  await updateAllTags((tags) => tags.filter((t) => t !== tag));
}

// One search box, no scope: text in INSPIRE's syntax is searched that way (inspire-style.js; nothing is sent), anything
// else as keywords, in the notes too.
const noteTextOf = (p) => (p.noteFile && (noteTexts.get(p.noteFile) || {}).text) || "";

function searchMatcher(text) {
  if (isInspireQuery(text)) return inspireStyleMatcher(text);
  const keywords = keywordMatcher(text);
  return (p) => keywords({ ...p, noteText: noteTextOf(p) });
}

// ---- The list: one paper a row ----
// Columns that are only icons have no name. When there is little room, the authors' column goes, then the database links.
function columns() {
  const refs = rowDbs().length + 1; // (+ DOI)
  return [
    { key: "author", label: tr("search.scope.authors"), flex: 1.6, min: 110 },
    { key: "title", label: tr("search.scope.title"), flex: 3, min: 220 },
    { key: "arxiv", label: "arXiv", w: 164 },
    { key: "refs", w: refs * 19 + (refs - 1) * 5 },
    { key: "lit", w: (listEl.clientWidth || 900) < LIT_WIDE ? 26 : 124, narrow: (listEl.clientWidth || 900) < LIT_WIDE },
    { key: "journal", w: 22 },
    { key: "note", w: 22 },
    { key: "folder", w: 22 },
  ];
}
const GAP = 12;
const LIT_WIDE = 860; // narrower lists have one menu button instead of Refs / Cited / Bib
const SORTABLE = ["author", "title", "arxiv"];

function fitColumns() {
  let cols = columns();
  const width = (listEl.clientWidth || 900) - 28;
  const need = (title) => cols.reduce((sum, c) => sum + (c.w || (c.key === "title" ? title : c.min)), 0) + GAP * (cols.length - 1);
  if (need(220) > width + 80) cols = cols.filter((c) => c.key !== "author");
  if (need(90) > width) cols = cols.filter((c) => c.key !== "refs"); // (very narrow: the database links go too)
  if (need(60) > width) cols = cols.map((c) => (c.key === "arxiv" ? { ...c, w: 140 } : c));
  if (widths.author && widths.title && cols.some((c) => c.key === "author")) {
    const others = cols.filter((c) => c.w).reduce((sum, c) => sum + c.w, 0);
    const room = width - others - GAP * cols.length; // (one more gap: the spacer)
    const author = Math.max(80, Math.min(widths.author, room - 160));
    const title = Math.max(160, Math.min(widths.title, room - author));
    cols = cols.map((c) => (c.key === "author" ? { ...c, w: author } : c.key === "title" ? { ...c, w: title } : c));
    cols.splice(2, 0, { key: "space", flex: 1 }); // room left over goes here: the right-hand columns stay at the edge
  }
  return { cols, template: cols.map((c) => (c.w ? c.w + "px" : "minmax(0," + c.flex + "fr)")).join(" ") };
}

function loadWidths() {
  try {
    const w = JSON.parse(localStorage.getItem(WIDTHS_KEY) || "null");
    if (w && Number.isFinite(w.author) && Number.isFinite(w.title)) widths = { author: w.author, title: w.title };
  } catch (e) {}
}

// While a column line is dragged only the widths change: nothing is redrawn (the handle stays under the mouse).
function applyWidths() {
  const f = fitColumns();
  const at = f.cols.findIndex((c) => c.key === "space");
  for (const row of listEl.querySelectorAll(".head-row, .paper")) {
    const space = row.querySelector(":scope > .space");
    if (at >= 0 && !space) row.insertBefore(node("div", "space"), row.children[at]);
    if (at < 0 && space) space.remove();
    row.style.gridTemplateColumns = f.template;
  }
  fillAuthors();
}

function sizer(key) {
  const handle = node("span", "sizer");
  handle.title = tr("lib.width.tip");
  handle.onpointerdown = (e) => {
    e.preventDefault();
    const now = (name) => listEl.querySelector('.head-row > [data-col="' + name + '"]').getBoundingClientRect().width;
    const author = now("author"), title = now("title"), from = e.clientX;
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove = (m) => {
      let dx = m.clientX - from;
      if (key === "author") { // the line between the two moves
        dx = Math.max(80 - author, Math.min(dx, title - 160));
        widths = { author: author + dx, title: title - dx };
      } else widths = { author, title: Math.max(160, title + dx) };
      applyWidths();
    };
    handle.onpointerup = handle.onpointercancel = () => {
      handle.onpointermove = null;
      widths = { author: now("author"), title: now("title") }; // what is really shown
      try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths)); } catch (err) {}
    };
  };
  handle.ondblclick = () => {
    widths = {};
    try { localStorage.removeItem(WIDTHS_KEY); } catch (err) {}
    applyWidths();
  };
  return handle;
}

function headRow(f) {
  const head = node("div", "row head-row");
  head.style.gridTemplateColumns = f.template;
  const named = f.cols.some((c) => c.key === "author");
  for (const c of f.cols) {
    const cell = node("div", c.key === "space" ? "space" : "");
    cell.dataset.col = c.key;
    if (SORTABLE.includes(c.key) && !inLibrary()) {
      cell.append(node("span", "col-sort", c.label)); // (INSPIRE's lists are ordered by date: the buttons above)
    } else if (SORTABLE.includes(c.key)) {
      const on = sort.key === c.key;
      const b = node("button", "col-sort" + (on ? " sorted" : ""), c.label);
      b.title = tr("lib.sort.tip");
      b.append(node("span", on ? "arrow" : "arrow hint", on ? (sort.desc ? " ▼" : " ▲") : " ⇅"));
      b.onclick = () => setSort(c.key);
      cell.append(b);
      if (named && c.key !== "arxiv") cell.append(sizer(c.key));
    }
    head.append(cell);
  }
  return head;
}

function versionSelect(p) {
  const box = node("select", "ver");
  box.title = tr("lib.version.tip");
  box.setAttribute("aria-label", box.title);
  for (const v of sortedVersions(p).reverse()) {
    const option = node("option", "", versionLabel(v));
    option.value = v;
    box.append(option);
  }
  const line = node("option", "", "────");
  line.disabled = true;
  const del = node("option", "", tr("lib.version.delete", { v: versionLabel(versionOf(p)) }));
  del.value = "@delete";
  box.append(line, del);
  box.value = versionOf(p);
  box.onchange = () => {
    if (box.value !== "@delete") return chooseVersion(p, box.value);
    box.value = versionOf(p);
    deletePaper(p, [versionOf(p)]);
  };
  return box;
}

// Get the PDF of a paper that has none: arXiv papers from arXiv; others from their DOI or ADS page.
function getPdfLink(p) {
  const a = node("a", "ver get", tr("lib.get"));
  a.target = "_blank";
  if (isArxivKey(p.id)) {
    a.href = "open.html?id=" + encodeURIComponent(p.id);
    a.title = tr("paper.getpdf.tip");
  } else if (paperKind(p.id) === "ads") {
    a.href = adsAbstractUrl(p.id.slice(4));
    a.title = tr("paper.getpdf.ads.tip");
  } else {
    a.href = "https://doi.org/" + p.doi;
    a.title = tr("paper.getpdf.doi.tip");
  }
  return a;
}

const CELLS = {
  author(p, cell) { // filled by fillAuthors() once the width is known
    cell.className = "authors";
    cell.title = authorText(p);
  },
  title(p, cell) {
    const about = [p.year || (p.journal && p.journal.year), p.published || (p.journal && p.journal.name)].filter(Boolean).join(" \u00b7 ");
    if (p.remote) { // not saved: the title gets the PDF and opens it (without an arXiv number: the journal's page)
      const url = p.arxiv ? "open.html?id=" + encodeURIComponent(p.arxiv) : p.doi ? "https://doi.org/" + p.doi : "https://inspirehep.net/literature/" + p.recid;
      const a = node("a", "title", p.title);
      a.href = url;
      a.target = "_blank";
      a.title = p.title + (about ? "\n" + about : "") + "\n" + (p.arxiv ? tr("paper.getpdf.tip") : tr("paper.getpdf.doi.tip"));
      cell.append(a);
      return;
    }
    const target = titleTarget(p);
    const a = node("a", "title", p.title || paperLabel(p.id, p));
    a.href = target.href;
    if (target.pdf) a.target = "_blank"; // (a PDF opens in a new tab; the note in this one)
    const versions = sortedVersions(p);
    a.title = (p.title || paperLabel(p.id, p)) + (about ? "\n" + about : "") + "\n" + (target.fetch ? tr("paper.getpdf.tip") : !target.pdf ? tr("paper.nopdf")
      : tr("lib.open.tip", { v: versions.length ? versionLabel(versionOf(p)) : tr("journal") }));
    cell.append(a);
  },
  arxiv(p, cell) {
    cell.className = "idcell";
    const arxiv = p.remote ? !!p.arxiv : isArxivKey(p.id);
    const db = dbLinks.find((l) => l.host === "arxiv.org");
    const number = node(arxiv && db ? "a" : "span", "number", arxiv ? p.id : "—");
    if (arxiv && db) {
      number.href = db.template.replace("{id}", p.id);
      number.target = "_blank";
      number.title = tr("db.open", { name: db.name });
    } else if (!arxiv && !p.remote) number.title = paperLabel(p.id, p);
    cell.append(number);
    if (p.remote) {
      if (!p.arxiv) return;
      const get = node("button", "ver get", getting.has(p.arxiv) ? "\u2026" : tr("lib.get"));
      get.title = tr("lib.get.tip");
      get.disabled = getting.has(p.arxiv);
      get.onclick = () => getRemote(p).catch(showError);
      cell.append(get);
      return;
    }
    if (Object.keys(p.versions).length) cell.append(versionSelect(p));
    else if (!p.journal) cell.append(getPdfLink(p));
  },
  refs(p, cell) {
    cell.className = "refs";
    for (const db of rowDbs()) cell.append(dbBadge(dbLetter(db), db.color, db.name, dbHref(db, p)));
    const doi = dbBadge(DOI_LINK.letter, DOI_LINK.color, DOI_LINK.name, p.doi ? "https://doi.org/" + p.doi : "");
    const journal = p.journal ? [p.journal.name, p.journal.year].filter(Boolean).join(" ") : "";
    if (journal) doi.title += " (" + journal + ")";
    cell.append(doi);
  },
  lit(p, cell, column) {
    litCell(p, cell, column.narrow);
  },
  journal(p, cell) { // the saved journal PDF: opens on a click, deleted by a right-click
    if (!p.journal) {
      const off = node("span", "row-icon jnl off");
      off.title = tr("lib.journal.none");
      off.append(icon("journal"));
      cell.append(off);
      return;
    }
    const a = node("a", "row-icon jnl");
    a.href = "open.html?id=" + encodeURIComponent(p.id) + "&journal=1";
    a.target = "_blank";
    a.title = tr("lib.journal.tip", { name: [p.journal.name, p.journal.year].filter(Boolean).join(" ") || tr("journal") });
    a.setAttribute("aria-label", a.title);
    a.append(icon("journal"));
    a.oncontextmenu = (e) => {
      e.preventDefault();
      deletePaper(p, [JOURNAL]);
    };
    cell.append(a);
  },
  note(p, cell) {
    if (p.remote) return cell.append(offIcon("note", tr("lib.savefirst")));
    cell.append(noteButton(p));
  },
  folder(p, cell) {
    if (p.remote) return cell.append(offIcon("folder", tr("lib.savefirst")));
    cell.append(iconButton("folder", "reveal", tr("paper.reveal") + " — " + tr(hasPdf(p) ? "paper.reveal.tip" : "note.reveal.tip"), () => revealPaper(p)));
  },
};

function paperRow(p, i, f) {
  const row = node("div", "row paper" + (i % 2 ? " odd" : "") + (p.remote ? " remote empty-pdf" : hasPdf(p) ? "" : " empty-pdf") + (selected.has(p.id) ? " sel" : "") + (cursor === p.id ? " cur" : ""));
  row.style.gridTemplateColumns = f.template;
  row.dataset.id = p.id;
  row.draggable = !p.remote;
  for (const c of f.cols) {
    const cell = node("div", c.key === "space" ? "space" : "");
    if (CELLS[c.key]) CELLS[c.key](p, cell, c);
    row.append(cell);
  }
  row.onclick = (e) => {
    if (e.target.closest("a, button, select, .link")) return;
    chooseRow(p.id, e.shiftKey, e.metaKey || e.ctrlKey);
  };
  row.ondragstart = () => {
    dragIds = selected.has(p.id) ? chosenIds() : [p.id];
  };
  return row;
}

// Choose a row (Shift: the range from the last one; Cmd/Ctrl: add or take away). The rows are not drawn again.
function chooseRow(id, range, toggle) {
  const ids = shownList.map((p) => p.id);
  if (range && ids.includes(anchor)) {
    const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y);
    for (let i = a; i <= b; i++) selected.add(ids[i]);
  } else if (toggle) {
    selected.has(id) ? selected.delete(id) : selected.add(id);
    anchor = id;
  } else {
    selected.clear();
    selected.add(id);
    anchor = id;
  }
  cursor = id;
  showChosen();
}

function showChosen() {
  for (const row of listEl.querySelectorAll(".paper")) {
    row.classList.toggle("sel", selected.has(row.dataset.id));
    row.classList.toggle("cur", row.dataset.id === cursor);
  }
  renderTags();
}

// As many family names as the column holds, then "+N" for the rest (the first one is always there).
const ruler = document.createElement("canvas").getContext("2d");
function fillAuthors() {
  const cells = [...listEl.querySelectorAll(".paper > .authors")];
  if (!cells.length) return;
  const width = cells[0].clientWidth - 2;
  const family = getComputedStyle(cells[0]).fontFamily;
  const measure = (text, size) => {
    ruler.font = size + "px " + family;
    return ruler.measureText(text).width;
  };
  const byId = new Map(shownList.map((p) => [p.id, p]));
  for (const cell of cells) {
    const p = byId.get(cell.parentElement.dataset.id);
    if (!p) continue;
    const names = p.authors || [];
    const total = Math.max(p.authorCount || 0, names.length);
    let n = names.length;
    const need = () => measure(names.slice(0, n).map(surname).join(", "), 13) + (total > n ? measure(" +" + (total - n), 12) : 0);
    while (n > 1 && need() > width) n--;
    cell.textContent = "";
    names.slice(0, n).forEach((name, i) => {
      if (i) cell.append(", ");
      const link = node("span", "link", surname(name));
      link.title = tr("lib.offer.author", { name });
      link.onclick = () => goTo({ kind: "author", name }); // INSPIRE's list of the author, saved and unsaved together
      cell.append(link);
    });
    if (total > n) cell.append(node("span", "more", " +" + (total - n)));
  }
}

function render() {
  closeMenu();
  document.getElementById("db-inspire").classList.toggle("on", trail[0].kind === "inspire");
  if (!inLibrary()) return renderPlace();
  renderTrail([]);
  const searched = searchMatcher(searchEl.value);
  const inView = VIEWS[view][1];
  const shown = papers.filter((p) => {
    return searched(p) && inView(p) &&
      [...selectedTags].every((t) => tagsOf(p).includes(t)) &&
      !(sort.key === "arxiv" && !isArxivKey(p.id)); // journal-only papers have no arXiv number
  });
  const sorted = sortPapers(shown);
  shownList = sorted.slice(0, limit);
  for (const id of [...selected]) if (!shownList.some((p) => p.id === id)) selected.delete(id);
  if (!shownList.some((p) => p.id === cursor)) cursor = null;
  renderViews();
  renderChips();
  renderTags();
  const scrollTop = listEl.scrollTop;
  listEl.textContent = "";
  if (papers.length) {
    const f = fitColumns();
    listEl.append(headRow(f), ...shownList.map((p, i) => paperRow(p, i, f)));
    if (!shownList.length) listEl.append(node("div", "no-match", tr("lib.nomatch")));
  } else if (inspireMore) listEl.append(headRow(fitColumns()));
  if (sorted.length > limit) {
    const more = node("button", "show-more", tr("list.showmore", { n: sorted.length - limit }));
    more.onclick = () => {
      limit += 200;
      render();
    };
    listEl.append(more);
  }
  // beyond the library: Return adds INSPIRE's results below
  if (inspireMore) {
    const above = new Set(shownList.map((p) => p.id));
    const others = rowsOf(inspireMore.hits).filter((p) => !above.has(p.id));
    const partial = inspireMore.total > inspireMore.hits.length ? tr("lib.more.partial", { n: inspireMore.hits.length, total: inspireMore.total }) : "";
    listEl.append(node("div", "divider", tr("lib.more.inspire", { n: others.length, label: inspireMore.label }) + partial));
    const f = fitColumns();
    others.forEach((p, i) => listEl.append(paperRow(p, i, f)));
    shownList = shownList.concat(others);
  }
  fillAuthors();
  listEl.scrollTop = scrollTop; // stay where we were when only the list changed
  const count = !papers.length ? "" : shown.length === papers.length ? tr("lib.count", { n: papers.length }) : tr("list.count", { shown: shown.length, total: papers.length });
  countEl.textContent = count && isInspireQuery(searchEl.value) ? tr("search.scope.inspire") + " \u00b7 " + count : count; // (say which way it was read)
  msgEl.textContent = view === "mine" && !myPapers ? tr("filter.mine.noauthor") : "";
  if (!papers.length && !inspireMore) {
    const empty = node("div", "empty");
    empty.innerHTML = MARK_SVG; // fixed markup defined above
    empty.append(node("p", "", tr("empty.title")), node("p", "status", tr("empty.hint")));
    listEl.append(empty);
  }
}

// A list from INSPIRE, in the same table (INSPIRE's order; no filters).
function renderPlace() {
  const step = place();
  shownList = rowsOf(step.hits || []);
  for (const id of [...selected]) if (!shownList.some((p) => p.id === id)) selected.delete(id);
  if (!shownList.some((p) => p.id === cursor)) cursor = null;
  renderViews();
  renderChips();
  chipsEl.textContent = "";
  renderTags();
  renderTrail(shownList);
  const scrollTop = listEl.scrollTop;
  listEl.textContent = "";
  const f = fitColumns();
  listEl.append(headRow(f), ...shownList.map((p, i) => paperRow(p, i, f)));
  if (!shownList.length) listEl.append(node("div", "no-match", tr(step.kind === "inspire" && !step.q ? "lib.inspire.hint" : "lib.nomatch")));
  if (step.hits && step.hits.length < step.total && step.page < 400) {
    const next = node("button", "show-more", tr("lib.inspire.next", { total: step.total }));
    next.onclick = nextPage;
    listEl.append(next);
  }
  fillAuthors();
  listEl.scrollTop = scrollTop;
  countEl.textContent = shownList.length ? tr("list.count", { shown: shownList.length, total: step.total }) : "";
}

// Redraw from the top: used when the user changes the search, order or filters.
function refresh() {
  openLibraryPlace();
  inspireMore = null;
  limit = PAGE;
  listEl.scrollTop = 0;
  selected.clear();
  cursor = null;
  saveViewSettings(); // (every change of the search or the filters ends here)
  render();
}

// Show the paper's PDF in the system's file manager (the newest arXiv version, or the journal version; or its note).
async function revealPaper(p) {
  const versions = sortedVersions(p);
  const file = versions.length ? p.versions[versionOf(p)] : p.journal ? p.journal.file : p.noteFile;
  const before = msgEl.textContent;
  msgEl.textContent = tr("reveal.working");
  try {
    await withBusy("", () => revealInFolder(currentDir, file));
    msgEl.textContent = before;
  } catch (e) {
    msgEl.textContent = tr("reveal.failed", { msg: e.message });
  }
}

// Delete the given saved versions of a paper from the papers folder and update the index.
async function deletePaper(p, versions) {
  const files = versions.map((v) => (v === JOURNAL ? p.journal.file : p.versions[v]));
  const keepsNote = (p.noteFile || p.note) && versions.length === Object.keys(p.versions).length + (p.journal ? 1 : 0);
  if (!confirm(tr("paper.delete.confirm", { title: p.title || p.id, files: files.join("\n") }) + (keepsNote ? tr("paper.delete.keepnote") : ""))) return;
  const busy = startBusy(tr("busy.saving"));
  try {
    if ((await currentDir.requestPermission({ mode: "readwrite" })) !== "granted") {
      msgEl.textContent = tr("err.noaccess");
      return;
    }
    for (const file of files) {
      try {
        await currentDir.removeEntry(file);
      } catch (e) {
        if (e.name !== "NotFoundError") throw e; // already gone: just drop the index entry
      }
    }
    await updateIndex(currentDir, (index) => {
      const entry = index[p.id];
      if (!entry) return;
      for (const v of versions) {
        if (v === JOURNAL) delete entry.journal;
        else delete entry.versions[v];
      }
      if (!hasPdf(entry) && !entry.note) delete index[p.id]; // (a paper with a note stays, with its note)
      else touch(entry);
    });
    readSeq++;
    papers = await readPapers(currentDir);
    render();
  } catch (e) {
    showError(e);
  } finally {
    endBusy(busy);
  }
}

// A text with a link to the settings page (the dictionary text is fixed; the link markup is built here).
function withSettingsLink(key) {
  return tr(key, { settings: '<a href="options.html">' + tr("lib.settings") + "</a>" });
}

function showError(e) {
  recoveryEl.hidden = true;
  logProblem("library", e);
  if (e.name === "StalledError") {
    showStalled(msgEl, e);
  } else if (e.name === "NotFoundError") {
    msgEl.innerHTML = withSettingsLink("folder.notfound.link");
  } else {
    msgEl.textContent = tr("err.generic", { msg: e.message });
  }
}

// Update index: merge sync conflict copies, drop entries of deleted files, add new files, fill empty titles.
let rebuilding = false;
async function runRebuild(dir) {
  if (rebuilding) return;
  rebuilding = true;
  const busy = startBusy(tr("busy.updating"));
  let cancelled = false;
  rebuildBtn.disabled = true;
  cancelBtn.hidden = false;
  cancelBtn.onclick = () => {
    cancelled = true;
    cancelBtn.disabled = true;
  };
  try {
    if ((await dir.requestPermission({ mode: "readwrite" })) !== "granted") {
      msgEl.textContent = tr("err.noaccess");
      return;
    }
    msgEl.textContent = tr("rebuild.scanning");
    const r = await rebuildIndex(dir, {
      report: (text) => (msgEl.textContent = text),
      isCancelled: () => cancelled,
      confirmRemoval: (count, total) =>
        confirm(tr("rebuild.confirm", { count, total })),
    });
    readSeq++;
    papers = await readPapers(dir);
    render();
    await showIndexTime();
    let note = " " + (r.refreshed ? tr("rebuild.summary.updated", { added: r.added, removed: r.removed, updated: r.refreshed }) : tr("rebuild.summary", { added: r.added, removed: r.removed }));
    if (r.cancelled) note += tr("rebuild.stopped");
    if (r.failedBatches) note += tr("rebuild.failed");
    msgEl.textContent += note;
    await updateImportBanner();
  } catch (e) {
    if (e instanceof IndexError) await showRecovery(dir, e);
    else showError(e);
  } finally {
    endBusy(busy);
    rebuilding = false;
    rebuildBtn.disabled = false;
    cancelBtn.hidden = true;
    cancelBtn.disabled = false;
  }
}

// ---- PDFs that were added to the folder by hand: only a note here; the work is done in Settings (import-ui.js) ----
// Shown only after a rename run in Settings that left files behind (the flag `importNotice`), until the user closes it with
// the cross; the next rename run in Settings can bring it back.
async function updateImportBanner() {
  let count = 0;
  try {
    if ((await chrome.storage.local.get("importNotice")).importNotice) {
      count = (await findUnmanagedPdfs(currentDir)).length + (await findUnversionedFiles(currentDir)).length;
      if (!count) await chrome.storage.local.set({ importNotice: false }); // everything was dealt with
    }
  } catch (e) {} // not essential
  importBannerEl.textContent = "";
  importBannerEl.hidden = !count;
  if (!count) return;
  const link = node("a", "", tr("lib.settings"));
  link.href = "options.html";
  const close = node("button", "banner-x", "\u00d7");
  close.title = tr("import.close");
  close.onclick = async () => {
    await chrome.storage.local.set({ importNotice: false });
    importBannerEl.hidden = true;
  };
  importBannerEl.append(node("span", "", tr("import.banner.lib", { n: count })), link, close);
}

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

// The index file cannot be read: offer the ways out instead of ever overwriting it.
async function showRecovery(dir, err) {
  importBannerEl.hidden = true;
  listEl.textContent = "";
  recoveryEl.hidden = false;
  recoveryEl.textContent = "";
  const text = document.createElement("p");
  text.textContent = err.message;
  recoveryEl.append(text);
  msgEl.textContent = "";
  if (err.kind === "newer") return;

  const note = document.createElement("p");
  note.className = "muted";
  note.textContent = err.kind === "missing" ? tr("recovery.note.missing") : tr("recovery.note", { name: DAMAGED_NAME });
  recoveryEl.append(note);

  const restore = document.createElement("button");
  restore.textContent = tr("recovery.restore");
  restore.disabled = !(await hasBackup(dir));
  restore.title = restore.disabled ? tr("recovery.restore.none") : tr("recovery.restore.tip");
  restore.onclick = async () => {
    try {
      await restoreIndexBackup(dir);
      recoveryEl.hidden = true;
      await show(dir);
    } catch (e) {
      text.textContent = tr("err.generic", { msg: e.message });
    }
  };
  const reset = document.createElement("button");
  reset.textContent = tr("recovery.reset");
  reset.title = tr("recovery.reset.tip");
  reset.onclick = async () => {
    if (!confirm(tr("recovery.reset.confirm"))) return;
    try {
      await resetIndex(dir);
      recoveryEl.hidden = true;
      await show(dir);
      await runRebuild(dir);
    } catch (e) {
      text.textContent = tr("err.generic", { msg: e.message });
    }
  };
  recoveryEl.append(restore, " ", reset);
}

const show = (dir) => withBusy(tr("busy.loading"), () => showLibrary(dir));

// ---- A paper added from another tab ("Add to library" in Today's arXiv), or asked for ("In library" there) ----
// The page that saved it says so on this channel; the library answers, comes to the front, and highlights the paper for
// a few seconds (showing it even if the search or a filter would hide it). Opened as library.html?highlight=<id> when no
// library tab was open.
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("papurr") : null;
if (channel) {
  channel.onmessage = async (e) => {
    const m = e.data || {};
    if ((m.type !== "added" && m.type !== "show") || !currentDir) return;
    if (m.quiet) { // a paper saved from the INSPIRE page: read the list again, nothing else moves (no jump, no highlight)
      await reloadQuietly();
      return;
    }
    channel.postMessage({ type: "shown", id: m.id });
    try {
      const tab = await chrome.tabs.getCurrent();
      if (tab) {
        await chrome.tabs.update(tab.id, { active: true });
        if (chrome.windows) await chrome.windows.update(tab.windowId, { focused: true });
      }
    } catch (err) {} // (only bringing the tab forward failed)
    await reloadQuietly();
    highlight(m.id);
  };
}

function highlight(id) {
  if (!inLibrary()) {
    openLibraryPlace();
    render();
  }
  const find = () => listEl.querySelector('.paper[data-id="' + CSS.escape(id) + '"]');
  if (!find() && papers.some((p) => p.id === id)) {
    searchEl.value = "";
    view = "all";
    selectedTags.clear();
    saveViewSettings();
    if (sort.key === "arxiv") sort = { key: "added", desc: true };
    render();
  }
  if (!find() && papers.some((p) => p.id === id)) {
    limit = papers.length; // (it is further down than the papers drawn so far)
    render();
  }
  const el = find();
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 4000);
}

// Read the list again without changing the search, filters or scroll position. One reading at a time: a call that comes
// while one runs makes it read once more afterwards, and waits for that. A reading that was started before another one
// (here or by a delete, an update, a drop: they count readSeq too) is dropped, so an old list never replaces a newer one.
let readSeq = 0;
let reloadRun = null;
let reloadAgain = false;
function reloadQuietly() {
  if (reloadRun) {
    reloadAgain = true;
    return reloadRun;
  }
  reloadRun = (async () => {
    try {
      do {
        reloadAgain = false;
        try {
          const seq = ++readSeq;
          const list = await readPapers(currentDir);
          if (seq !== readSeq) continue;
          papers = list;
          if (needsNoteTexts()) await loadNoteTexts();
          render();
          await showIndexTime();
        } catch (e) {} // the next full load shows any problem
      } while (reloadAgain);
    } finally {
      reloadRun = null;
    }
  })();
  return reloadRun;
}

let mergedCopies = 0;

// Say so when the sync made conflict copies of the index: merged ones (they are deleted), or ones that could not be read.
async function showSyncNote(merged) {
  const left = await findConflictCopies(currentDir).catch(() => []);
  const parts = [];
  if (merged) parts.push(tr("sync.merged", { n: merged }));
  if (left.length) parts.push(tr("sync.left", { n: left.length, names: left.join(", ") }));
  syncNoteEl.textContent = parts.join(" ");
  syncNoteEl.hidden = !parts.length;
}

async function showLibrary(dir) {
  currentDir = dir;
  dbLinks = await getDbLinks();
  try {
    mergedCopies = await mergeConflictCopies(dir); // pick up changes made on another computer
    readSeq++;
    papers = await readPapers(dir);
  } catch (e) {
    if (e instanceof IndexError) return showRecovery(dir, e);
    throw e;
  }
  recoveryEl.hidden = true;
  await showSyncNote(mergedCopies);
  limit = PAGE;
  if (view === "mine" && !myPapers) await loadMyPapers().catch(() => {});
  render();
  searchNotes(); // (a remembered search)
  if (!inLibrary()) msgEl.textContent = ""; // (opened on the INSPIRE search: its list does not touch the message line)
  await showIndexTime();
  rebuildBtn.hidden = false;
  rebuildBtn.onclick = () => runRebuild(dir);
  await updateImportBanner();
}

async function main() {
  await i18nReady; // texts below depend on the language
  syncShared(); // (the settings kept in the papers folder, when it can be used without asking)
  msgEl.textContent = tr("loading");
  const wantsInspire = new URLSearchParams(location.search).get("place") === "inspire";
  if (wantsInspire) openInspirePlace();
  const dir = await loadDir();
  if (!dir) {
    msgEl.innerHTML = withSettingsLink("folder.none.link");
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
        show(dir).then(arrive).catch(showError);
      }
    };
    return;
  }
  await show(dir);
  arrive();
}

// ---- Coming back: the list is shown as it was left (history 126) ----
const PLACE_KEY = "libraryPlace";
let placeRestored = false; // (nothing is written before the kept place has been used)
function savePlace() {
  if (!placeRestored || !papers.length) return;
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify({ scroll: listEl.scrollTop, cursor, selected: [...selected], limit, trail: inLibrary() ? null : trail, libraryQuery }));
  } catch (e) {} // (e.g. a very long INSPIRE list: only the place is lost)
}
function restorePlace() {
  placeRestored = true;
  let was = null;
  try {
    was = JSON.parse(localStorage.getItem(PLACE_KEY) || "null");
  } catch (e) {}
  if (!was || typeof was !== "object") return;
  if (Array.isArray(was.trail) && was.trail.length && was.trail[0] && was.trail[was.trail.length - 1].kind !== "library") {
    trail = was.trail;
    if (typeof was.libraryQuery === "string") libraryQuery = was.libraryQuery;
    showPlace(); // (what was read from INSPIRE then: nothing is asked again)
  }
  if (Number(was.limit) > limit) limit = Number(was.limit);
  cursor = typeof was.cursor === "string" ? was.cursor : null;
  selected.clear();
  for (const id of Array.isArray(was.selected) ? was.selected : []) selected.add(id);
  render();
  listEl.scrollTop = Number(was.scroll) || 0;
}
// The list has been read: back to the kept place, and to the paper another page asked to see (?highlight=<id>).
function arrive() {
  restorePlace();
  const wanted = new URLSearchParams(location.search).get("highlight");
  if (!wanted) return;
  highlight(wanted);
  history.replaceState(null, "", location.pathname); // (a reload goes back to where one was, not to this paper again)
}
window.addEventListener("pagehide", savePlace);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && savePlace());

// ---- "My papers" (filter): the user's papers from INSPIRE (the research profile's author page; no AI) ----
// Kept in the browser for a week (`myPapers`); asked again only when this filter is chosen and the list is older.
let myPapers = null; // { ids: Set of arXiv ids, dois: Set }
const MY_PAPERS_DAYS = 7;
async function loadMyPapers() {
  const { profileSettings, myPapers: kept } = await chrome.storage.local.get(["profileSettings", "myPapers"]);
  const author = parseInspireAuthorId((profileSettings && profileSettings.url) || "");
  if (!author) {
    myPapers = null;
    msgEl.textContent = tr("filter.mine.noauthor");
    return;
  }
  let list = kept && kept.author === author && Date.now() - Date.parse(kept.at) < MY_PAPERS_DAYS * 86400000 ? kept : null;
  if (!list) {
    list = { author, at: new Date().toISOString(), ids: [], dois: [] };
    await withBusy(tr("busy.fetching"), async () => {
      for (let page = 1; page <= 5; page++) {
        const url = "https://inspirehep.net/api/literature?q=" + encodeURIComponent("authors.recid:" + author) + "&size=200&page=" + page + "&fields=arxiv_eprints,dois";
        const hits = (await inspireJson(url)).hits.hits;
        for (const h of hits) {
          const m = h.metadata || {};
          for (const e of m.arxiv_eprints || []) if (e.value) list.ids.push(e.value);
          for (const d of m.dois || []) if (d.value) list.dois.push(d.value.toLowerCase());
        }
        if (hits.length < 200) break;
      }
    });
    await chrome.storage.local.set({ myPapers: list });
  }
  myPapers = { ids: new Set(list.ids), dois: new Set(list.dois) };
}

// When index.json was last written (by any computer: the file's own time, as the cloud delivered it).
async function showIndexTime() {
  const el = document.getElementById("index-time");
  try {
    const file = await (await currentDir.getFileHandle(INDEX_NAME)).getFile();
    el.textContent = tr("lib.indextime", { time: new Date(file.lastModified).toLocaleString(dateLocale(), { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) });
  } catch (e) {
    el.textContent = "";
  }
}

// Search is redrawn after a short pause so typing stays smooth with thousands of papers.
let searchTimer = null;
searchEl.addEventListener("input", () => {
  clearTimeout(searchTimer);
  if (!inLibrary()) return; // (a database search is sent by Return only)
  searchTimer = setTimeout(() => {
    if (!inLibrary()) return;
    refresh();
    searchNotes();
  }, 150);
});
// Keywords are looked for in the notes too. The list is searched at once; when notes had to be read, it is searched again.
const needsNoteTexts = () => !!searchEl.value.trim() && !isInspireQuery(searchEl.value);
let readingNotes = null;
async function searchNotes() {
  const unread = () => papers.some((p) => p.noteFile && (noteTexts.get(p.noteFile) || {}).m !== p.noteInfo.m);
  if (!currentDir || !needsNoteTexts() || readingNotes || !unread()) return;
  readingNotes = withBusy(tr("busy.notes"), loadNoteTexts).catch(() => {});
  await readingNotes;
  readingNotes = null;
  if (needsNoteTexts()) render();
}
tagFilterEl.addEventListener("input", renderTags);
// Return: in the library, INSPIRE's results are added below; in an INSPIRE list, a new search.
searchEl.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
  const q = searchEl.value.trim();
  if (!q) return;
  clearTimeout(searchTimer);
  if (inLibrary()) {
    refresh();
    searchNotes();
    alsoInspire(q, "\u201c" + q + "\u201d");
  } else goTo({ kind: "inspire", q });
});
document.getElementById("db-inspire").addEventListener("click", openInspirePlace);
document.getElementById("side-btn").addEventListener("click", () => document.body.classList.toggle("side-open"));
window.addEventListener("resize", () => ((currentDir && papers.length) || !inLibrary()) && render());

// ---- Keys: arrows choose a row, Enter opens it, N its note, "/" the search box, Escape lets go ----
document.addEventListener("keydown", (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  if (listWindowOpen()) return void (e.key === "Escape" && !listRun.busy && closeReadingList());
  const at = document.activeElement;
  const typing = at === searchEl;
  if (at && !typing && (at.tagName === "SELECT" || at.tagName === "INPUT" || at.tagName === "TEXTAREA")) return;
  const p = shownList.find((x) => x.id === cursor);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    if (!shownList.length) return;
    e.preventDefault();
    if (typing) at.blur();
    const now = shownList.findIndex((x) => x.id === cursor);
    const next = now < 0 ? 0 : Math.max(0, Math.min(now + (e.key === "ArrowDown" ? 1 : -1), shownList.length - 1));
    chooseRow(shownList[next].id, e.shiftKey, false);
    const row = listEl.querySelector(".paper.cur");
    if (row) row.scrollIntoView({ block: "nearest" });
  } else if (e.key === "Escape" && !typing) {
    selected.clear();
    cursor = null;
    showChosen();
  } else if (e.metaKey || e.ctrlKey || e.altKey || typing) {
    return;
  } else if (e.key === "Enter" && p && (!at || at === document.body)) {
    e.preventDefault();
    const a = listEl.querySelector(".paper.cur a.title");
    if (a) a.click();
  } else if ((e.key === "n" || e.key === "N") && p && !p.remote) {
    openNote(p);
  } else if (e.key === "/") {
    e.preventDefault();
    searchEl.focus();
  }
});

// ---- Adding a paper by dropping a PDF file or a link onto the page (always after a question) ----
document.addEventListener("dragstart", () => (insideDrag = true));
document.addEventListener("dragend", () => {
  insideDrag = false;
  dragIds = null;
});
const fromOutside = (e) => !insideDrag && e.dataTransfer && [...e.dataTransfer.types].some((t) => t === "Files" || t === "text/uri-list");
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!fromOutside(e)) return;
  dragDepth++;
  dropEl.hidden = false;
});
window.addEventListener("dragleave", (e) => {
  if (fromOutside(e) && --dragDepth <= 0) {
    dragDepth = 0;
    dropEl.hidden = true;
  }
});
window.addEventListener("dragover", (e) => fromOutside(e) && e.preventDefault());
window.addEventListener("drop", (e) => {
  if (!fromOutside(e)) return;
  e.preventDefault(); // (or Chrome would open the file instead of this page)
  dragDepth = 0;
  dropEl.hidden = true;
  const files = [...e.dataTransfer.files];
  if (!currentDir) return;
  if (files.length > 1) msgEl.textContent = tr("drop.one");
  else if (files.length) addDroppedPdf(files[0]).catch(showError);
  else addDroppedLink(e.dataTransfer.getData("text/uri-list").split(/\r?\n/).find((l) => l && !l.startsWith("#")) || "").catch(showError);
});

// A link to an arXiv paper (its abstract or PDF page): saved the usual way, by the open page.
function arxivFromLink(url) {
  const m = /^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d+)?(?:\.pdf)?\/?(?:[?#].*)?$/.exec(url);
  return m ? { id: m[1], version: m[2] || "" } : null;
}

async function addDroppedLink(url) {
  const paper = arxivFromLink(url);
  if (!paper) {
    msgEl.textContent = tr("drop.badlink");
    return;
  }
  if (!confirm(tr("drop.confirm.link", { name: "arXiv:" + paper.id + paper.version }))) return;
  let granted = false;
  try {
    granted = !!currentDir && (await folderPermission(currentDir)) === "granted";
  } catch (e) {}
  await saveInBackground({ id: paper.id, version: paper.version, show: true }, granted);
}

// A PDF file: identified by reading it, then a copy is put into the folder under Papurr's name. The original stays.
let adding = false;
async function addDroppedPdf(file) {
  if (!/\.pdf$/i.test(file.name)) {
    msgEl.textContent = tr("drop.notpdf");
    return;
  }
  if (adding) return;
  adding = true;
  const busy = startBusy(tr("drop.working"));
  try {
    if ((await currentDir.requestPermission({ mode: "readwrite" })) !== "granted") {
      msgEl.textContent = tr("err.noaccess");
      return;
    }
    const { items } = await planImport(currentDir, { incoming: file });
    const it = items[0];
    if (!it || it.status !== "rename") {
      msgEl.textContent = tr("drop.failed", { name: file.name, why: (it && it.why) || tr("import.why.none") });
      return;
    }
    const notes = it.notes.map((key) => "\n• " + tr(key)).join("");
    if (!confirm(tr("drop.confirm.file", { name: file.name, title: it.title || it.newName, newName: it.newName }) + notes)) return;
    const id = await addDroppedFile(currentDir, file, it);
    readSeq++;
    papers = await readPapers(currentDir);
    render();
    await showIndexTime();
    highlight(id);
  } finally {
    adding = false;
    endBusy(busy);
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.language) location.reload(); // the language was changed in Settings
  if (changes.notesChanged && currentDir && !rebuilding) reloadQuietly(); // a note was written in a note tab
  if (changes.opened && view === "recent" && inLibrary() && currentDir && !rebuilding) reloadQuietly();
});

// Coming back from a note with Back: the page may be restored as it was; read the list again (the note may have changed).
window.addEventListener("pageshow", (e) => {
  if (e.persisted && currentDir) reloadQuietly();
});

loadSortSettings();
loadViewSettings();
loadWidths();
i18nReady.then(() => showUpdateNotice(document.getElementById("update-notice")));
main().catch(showError);
