// "Today's arXiv" (the new interface, history 117): the latest announcement of the arXiv categories chosen in Settings.
// One paper a row (relevance mark, title, authors, number), the chosen paper's abstract in a window at the bottom with its
// operations at the right; on the left the order, the followed authors, the categories and a calendar of the kept
// announcement days. The legacy interface keeps the card list (today-legacy.js).
//
// The data side is the same as the legacy page's:
// The papers and their details come from arXiv's feed (new submissions and cross-lists, exactly as on arXiv's "new"
// pages; replacements are left out), with one request; the API is used only when the feed has no details, when it is
// empty, and for "Load more". When the feed has nothing (weekends, holidays)
// or fails, the announcement is reconstructed from submission times (latestAnnouncement in rank.js). Papers of the
// announcement are marked `latest`. The list is kept until the next announcement is due (see cacheIsFresh).
// With AI switched on in Settings and a research profile, the list can be ordered by relevance: the rank button
// (rankClick) asks the AI only for the papers of the latest announcement that have no score yet (rank.js); "Translate"
// (translateClick) asks about one abstract. These two clicks are the only places here that ask the AI.
const msgEl = document.getElementById("msg");
const listEl = document.getElementById("list");
const updatedEl = document.getElementById("today-updated");
const refreshBtn = document.getElementById("today-refresh");
const PAGE_SIZE = window.TODAY_PAGE_SIZE || 200; // papers per request; "Load more" adds one page (the tests use a small page)
const MAX_FIRST_PAGES = 5; // without the feed, the first load stops after this many requests
const FEED_DETAILS_PER_REQUEST = window.TODAY_IDS_PER_REQUEST || 100; // ids per API request for the details of the announced papers
// arXiv announces at 20:00 US Eastern time on Sunday to Thursday; the announcement is dated the next weekday (Monday to
// Friday). The kept list stays valid until the next announcement is due (plus a margin for the feed to update), because
// arXiv publishes once a day. A list made from submission times (no feed: weekends) is only an estimate of a growing
// batch, so it is kept for a shorter time. (Holidays without an announcement are not modelled: the list is then just
// fetched again once after each regular announcement time.)
const ESTIMATE_CACHE_MS = 6 * 60 * 60 * 1000;
// Earlier announcements: the list of each announcement that was fetched is kept on this computer (`todayHistory`), for the
// last HISTORY_DAYS announcement days of the followed categories. arXiv's feed only has the latest announcement; an
// earlier day that is not kept is fetched once, on a click, from arXiv's API (its official interface for programs), by
// submission time: that day is then an estimate (papers arXiv held back, and cross-lists of older papers, are missing).
let historyDays = 5; // chosen in Settings (getTodayDays)
const DAY_PAGE = window.TODAY_DAY_PAGE || 500; // papers per API request for an earlier day
const DAY_MAX_PAGES = 4;
const historyKeep = () => historyDays * 3; // entries kept in all (other category choices included)
const sideEl = document.getElementById("sidebody");
const calendarEl = document.getElementById("calendar");
const barEl = document.getElementById("bar");
let viewing = null; // null: the latest announcement; otherwise the kept entry being shown
let loadingNow = false; // a load is running: Refresh and the like wait (every click would be one more request to arXiv)
let cooldownUntil = 0; // arXiv refused or asked to slow down: no new request before this time
const COOLDOWN_MS = 60000;
const LIMITED_COOLDOWN_MS = 5 * 60000; // ("Rate exceeded.": every request in the meantime may keep the limit on longer)
let loadedAt = 0; // when the list in `papers` was made
let latestDate = ""; // the date of the latest announcement loaded (its kept copy is not offered as an earlier day)

let categories = [];
let papers = [];
let filter = ""; // "" = all followed categories, otherwise one of them
let inLibrary = new Set();
let canLoadMore = true;
let announced = null; // { date, new, cross, replace } from the feed, or { estimated: true }
let apiOffset = 0; // how far "Load more" has read the API listing
let sortMode = "newest"; // or "relevance"
try {
  sortMode = localStorage.getItem("todaySort") === "relevance" ? "relevance" : "newest";
} catch (e) {}
let ai = null; // with AI on: { settings, form, dir, profile, needsAccess, stamp, scores }
let ranking = null; // the running rank request: { job, since, item } (it can be cancelled)
let rankQueue = []; // rank requests waiting for it, each from its own click: { date, todo, click, tokens, stamp, using }
let asking = null; // the running "Why recommended" or translation request: { id, job, since, kind: "reason" | "translate" }
let translations = {}; // kept translated abstracts: id -> language -> translation (translate.js)
const adding = new Set(); // papers being saved through "Add to library"
// A paper saved in another tab (e.g. by "Add to library" below) is marked at once.
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("papurr") : null;
if (channel) {
  channel.onmessage = (e) => {
    const m = e.data || {};
    if (m.type !== "added") return;
    inLibrary.add(m.id);
    adding.delete(m.id);
    render();
  };
}

// The author's cat-and-ring mark (fixed markup); its ring spins while the list is being fetched.
const MARK_SVG = '<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path class="ring" d="M2.8 20.8 A14 5 -20 0 1 29.2 11.2" stroke-width="2.6"/><path class="head" d="M8.6 12 L9 3.5 L14.5 8 Z M23.4 12 L23 3.5 L17.5 8 Z" stroke-width="1.5" stroke-linejoin="round"/><circle class="head" cx="16" cy="16" r="9" stroke-width="0"/><path class="ring" d="M29.2 11.2 A14 5 -20 0 1 2.8 20.8" stroke-width="2.6"/></svg>';

// Show the spinning mark with a short text: in place of the list (first load, Refresh) or below it (Load more).
function showLoading(below) {
  const box = node("div", "loading" + (below ? " more" : ""));
  box.innerHTML = MARK_SVG; // fixed markup defined above
  box.append(node("p", "", tr("busy.fetching")));
  if (below) {
    listEl.querySelector(".show-more")?.remove();
    listEl.append(box);
  } else {
    listEl.textContent = "";
    listEl.append(box);
  }
  return box;
}

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

const locale = () => dateLocale();
const clock = (time) => new Date(time).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
const sameCats = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function get(url) {
  const res = await arxivApiFetch(url); // (paced for all of Papurr, see common.js)
  if (!res.ok) throw arxivError(res);
  const text = await res.text();
  if (!/<(rss|feed)[\s>]/.test(text)) throw new Error(tr("arxiv.badanswer")); // (a web page, or nothing: not an empty list)
  return text;
}

const request = async (start, count) => parseArxivListing(await get(arxivListingUrl(categories, start, count)));
const newestFirst = (list) => list.slice().sort((a, b) => (b.published || "").localeCompare(a.published || ""));
const addUnseen = (list, more) => {
  const seen = new Set(list.map((p) => p.id));
  return list.concat(more.filter((p) => !seen.has(p.id) && seen.add(p.id)));
};

// The kept list as it can be trusted: the right version, a list of papers, a time (see sanitizePapers).
function readCache(raw) {
  if (!raw || typeof raw !== "object" || raw.v !== 3 || !Array.isArray(raw.papers) || !Number.isFinite(raw.time)) return null;
  if (raw.announced && raw.announced.estimated) return null; // (a list made up from submission times by an earlier version: not shown as a day's list)
  const list = sanitizePapers(raw.papers);
  if (!list.length && raw.papers.length) return null;
  return { ...raw, papers: list, announced: raw.announced && typeof raw.announced === "object" ? raw.announced : null };
}

// "Dec 1, 9:30": when a list was made (the date matters: a list can be days old).
const stamp = (time) => new Date(time).toLocaleString(locale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

// The page never asks arXiv by itself: opening it only shows what is kept on this computer (`load(false)`: the kept list, however
// old, or a note that nothing is kept). arXiv is asked when the user clicks: "Get today's list" (`load(true)`), a day of the
// calendar that is not kept, "Load more". A request that fails leaves an empty list under the date that was asked for, with
// the reason and a way to try again (not the list that was shown before, which would look like the answer).
async function load(fetchNow) {
  if (loadingNow) return;
  if (inLater()) { // (coming back from the read-later list: today's list is what is shown next, not the list)
    viewing = null;
    papers = [];
  }
  if (fetchNow && Date.now() < cooldownUntil) {
    msgEl.textContent = tr("today.cooldown");
    return;
  }
  loadingNow = true;
  refreshBtn.disabled = true;
  msgEl.textContent = "";
  try {
    const cache = readCache((await chrome.storage.local.get("todayCache")).todayCache);
    const usable = !!cache && sameCats(cache.categories, categories);
    if (!fetchNow) {
      if (!usable) return await renderNotFetched();
      await showList(cache, cache.time, cacheIsFresh(cache, Date.now()) ? "updated" : "kept");
      noteNewer(false);
      return;
    }
    const at = Date.now();
    if (!papers.length) { // (nothing to show: the loading screen, with the rest of the page already there)
      showLoading(false);
      latestDate = latestDate || lastAnnouncedDate(Date.now());
      renderSide();
      await renderDays();
    } else if (!viewing) updatedEl.textContent = tr("today.refreshing", { time: stamp(loadedAt) });
    const startViewing = viewing;
    let next = await withBusy(tr("busy.fetching"), fetchToday);
    next = await settleDate(next);
    await keepQuietly(() => chrome.storage.local.set({ todayCache: { v: 3, categories, time: at, papers: next.papers, more: next.more, announced: next.announced, apiOffset: next.apiOffset } }));
    await keepQuietly(() => rememberAnnouncement(next.announced, next.papers));
    if (viewing !== startViewing) { // (a kept day was opened meanwhile: it stays; the calendar learns the new latest day)
      latestDate = announcementLabel(next.announced, at);
      await renderDays();
      return;
    }
    await showList(next, at, "updated");
    noteNewer(true);
    showStorageWarning(document.getElementById("storage-warning")); // (the list just kept may have filled it)
  } catch (e) {
    if (e && (e.status === 403 || e.status === 429 || e.status === 503)) cooldownUntil = Date.now() + (e.rateLimited ? LIMITED_COOLDOWN_MS : COOLDOWN_MS);
    await renderFailed(expectedToday(), e, () => load(true));
  } finally {
    loadingNow = false;
    refreshBtn.disabled = false;
  }
}

// The announcement the feed should show by now (arXiv renews it about four hours after announcing).
const expectedToday = () => lastAnnouncedDate(Date.now() - FEED_MARGIN_MS);

// Show a list as the latest one. `kind`: "updated" (just fetched, or kept and still current) or "kept" (fetched earlier, and arXiv
// may have a newer one).
async function showList(src, at, kind) {
  ({ papers, more: canLoadMore, announced, apiOffset } = src);
  viewing = null;
  loadedAt = at;
  updatedEl.textContent = kind === "kept" ? tr("today.kept", { time: stamp(at) }) : tr("today.updated", { time: clock(at) });
  // (the date is the list's own, as of the time it was made: see announcementLabel)
  latestDate = announcementLabel(announced, at);
  rearrange();
  render();
  await renderDays();
}

// What the list's place says when a list could not be got: the date that was asked for, the reason, and the ways on.
async function renderFailed(date, e, retry) {
  if (!latestDate || date > latestDate) latestDate = date;
  viewing = { date, categories, announced: { date }, papers: [], failed: true };
  papers = [];
  announced = viewing.announced;
  canLoadMore = false;
  apiOffset = 0;
  filter = "";
  chosen = null;
  updatedEl.textContent = "";
  rearrange();
  renderSide();
  barEl.textContent = "";
  barEl.append(node("span", "date", atNoon(date).toLocaleDateString(locale(), { month: "long", day: "numeric", weekday: "short", timeZone: "UTC" })));
  paneEl.hidden = true;
  listEl.textContent = "";
  const box = node("div", "empty load-failed");
  box.append(node("p", "", tr("today.failed.day", { date: dayLabel(date), msg: e.message })));
  const retryBtn = node("button", "retry", tr("today.retry"));
  retryBtn.onclick = retry;
  box.append(retryBtn);
  let cache = null;
  try {
    cache = readCache((await chrome.storage.local.get("todayCache")).todayCache);
  } catch (e2) {}
  if (cache && sameCats(cache.categories, categories)) {
    const kept = node("button", "show-kept", tr("today.showkept", { date: dayLabel(announcementLabel(cache.announced, cache.time)) }));
    kept.onclick = () => load(false);
    box.append(kept);
  }
  listEl.append(box);
  refreshBtn.hidden = false;
  try {
    await renderDays();
  } catch (e2) {}
  msgEl.textContent = "";
  offerConnectionCheck();
}

// Opened with nothing kept: said in the list's place (the way on is the button at the top left, and the calendar).
async function renderNotFetched() {
  latestDate = latestDate || lastAnnouncedDate(Date.now());
  renderSide();
  barEl.textContent = "";
  paneEl.hidden = true;
  listEl.textContent = "";
  const box = node("div", "empty not-fetched");
  box.append(node("p", "", tr("today.notfetched")));
  listEl.append(box);
  refreshBtn.hidden = false;
  await renderDays();
}

// The clock says a newer announcement is out than the list shows, or that arXiv has a holiday: said (never fetched by itself).
function noteNewer(asked) {
  if (viewing || !papers.length || !latestDate || msgEl.textContent) return;
  const expected = expectedToday();
  if (expected <= latestDate) return;
  const names = { date: dayLabel(expected), shown: dayLabel(latestDate) };
  msgEl.textContent = tr(ARXIV_HOLIDAYS.has(expected) ? "today.holiday" : asked ? "today.notyet" : "today.behind", names);
}

// ---- Earlier announcements ----
async function getHistory() {
  try {
    const { todayHistory } = await chrome.storage.local.get("todayHistory");
    return dropRepeatedDays((Array.isArray(todayHistory) ? todayHistory : [])
      .filter((h) => h && typeof h.date === "string" && /^\d{4}-\d\d-\d\d$/.test(h.date) && Array.isArray(h.categories) && Array.isArray(h.papers))
      .map((h) => ({ ...h, papers: sanitizePapers(h.papers), announced: h.announced && typeof h.announced === "object" ? h.announced : { date: h.date } })));
  } catch (e) {
    return [];
  }
}

// An announcement is made once: a list that arrives again under a later date (arXiv serving the same feed on a day without
// an announcement) is the earlier day's list. It keeps its own date, and is not counted as another day.
async function settleDate(next) {
  const date = next.announced && next.announced.date;
  if (!date) return next;
  const twin = (await getHistory()).find((h) => h.date < date && sameCats(h.categories, categories) && sameIdSet(h.papers, next.papers.filter((p) => p.latest)));
  return twin ? { ...next, announced: { ...next.announced, date: twin.date } } : next;
}

// Saving for later is a convenience: when it fails (e.g. the storage is full) the list is still shown.
async function keepQuietly(fn) {
  try {
    await fn();
  } catch (e) {}
}

// Keep the latest announcement (only one that arXiv dated: from the feed), and drop what is too old.
async function rememberAnnouncement(a = announced, list = papers) {
  if (!a || !a.date) return;
  await keepEntry({ date: a.date, categories, announced: a, papers: list.filter((p) => p.latest) });
}

async function keepEntry(entry) {
  const others = (await getHistory()).filter((h) => !(h.date === entry.date && sameCats(h.categories, categories)));
  const all = [entry, ...others].sort((a, b) => b.date.localeCompare(a.date));
  const mine = all.filter((h) => sameCats(h.categories, categories)).slice(0, historyDays);
  const rest = all.filter((h) => !sameCats(h.categories, categories));
  const entries = [...mine, ...rest].sort((a, b) => b.date.localeCompare(a.date));
  // (storage is limited, 10 MB: when a write fails, keep fewer and older days go first; never an error for the user)
  for (const keep of [historyKeep(), historyDays, 5, 2, 0]) {
    try {
      await chrome.storage.local.set({ todayHistory: entries.slice(0, keep) });
      return;
    } catch (e) {}
  }
}

const dayLabel = (date) => new Date(date + "T12:00:00Z").toLocaleDateString(locale(), { month: "short", day: "numeric", weekday: "short", timeZone: "UTC" });

// The announcement days before `date` ("YYYY-MM-DD"): arXiv announces on weekdays. (A holiday without an announcement
// shows as an empty day.)
function earlierWeekdays(date, n) {
  const days = [];
  for (let t = Date.parse(date + "T12:00:00Z") - 86400000; days.length < n; t -= 86400000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

// ---- what this page adds: choices, follows, the calendar ----
// Weekdays arXiv lists as its holidays (https://info.arxiv.org/help/availability.html, read 2026-12-01; add the next
// year's when it is published). An announcement may be deferred around them; they are only marked, never skipped.
const ARXIV_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-06-19", "2026-07-03", "2026-09-07", "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-10-11", "2027-11-11", "2027-11-25", "2027-12-24", "2027-12-31",
]);
let chosen = null; // id of the paper whose abstract is shown
let shownInPane = null;
let showLow = false; // low relevance is hidden until asked for
const folded = { follow: false, new: false, cross: true };
let japanese = true; // a translated paper shows the translation (switch: original / translation)
let hasNote = new Set();
// The "Read later" list is a tag of the library, so it is also seen and used there. The tag is written in the interface
// language, and the other languages' spellings count as the same tag; an existing spelling in the library is used again.
const LATER_TAGS = ["en", "ja", "zh"].map((l) => I18N[l]["today.later.tag"]);
const isLaterTag = (t) => LATER_TAGS.some((x) => x.toLowerCase() === String(t).toLowerCase());
const LATER_KEY = "later"; // the `date` of the entry shown for the list (it is not a day)
let laterEntries = new Map(); // id -> { title, authors, authorCount, added } of the library's papers on the list
const knownAbstracts = new Map(); // abstracts seen on this page: the library does not keep them
let laterBusy = false;
let authorsInLibrary = new Map();
let folder = null; // the papers folder, once it can be read
let follows = emptyFollows();
const paneEl = document.getElementById("pane");
const headEl = document.getElementById("phead");
const bodyEl = document.getElementById("pbody");
const actsEl = document.getElementById("acts");
const rateEl = document.getElementById("rate");
const peopleEl = document.getElementById("people");

const familyName = (name) => (/collaboration/i.test(name) ? name : String(name).trim().split(/\s+/).pop());
const allNames = (p) => p.names || p.authors || [];
const isFollowed = (p) => allNames(p).some(followMatcher(follows));
const inCategory = (p, cat) => !cat || p.categories.includes(cat) || (cat.indexOf(".") < 0 && p.categories.some((c) => c.startsWith(cat + ".")));

// A follow or unfollow, saved in the folder (a click: the folder may be asked for).
async function follow(name, on) {
  try {
    const dir = folder || (await loadDir());
    if (!dir) return void (msgEl.textContent = tr("follow.nofolder"));
    if ((await dir.requestPermission({ mode: "readwrite" })) !== "granted") return void (msgEl.textContent = tr("err.noaccess"));
    folder = dir;
    follows = await setFollow(dir, name, on);
    render();
    if (!peopleEl.hidden) people(false);
  } catch (e) {
    msgEl.textContent = tr("err.generic", { msg: e.message });
  }
}

const laterInfo = (e) => ({ title: e.title || "", authors: Array.isArray(e.authors) ? e.authors.filter((a) => typeof a === "string") : [], authorCount: Number(e.authorCount) || 0, added: e.added || "" });

// Put a saved paper on the "Read later" list, or take it off (a click: the folder may be asked for). Decided from the stored
// entry, not from the screen (the tag may have been changed in the library since).
async function toggleLater(p) {
  if (laterBusy) return;
  laterBusy = true;
  try {
    const dir = folder || (await loadDir());
    if (!dir) return void (msgEl.textContent = tr("follow.nofolder"));
    if ((await dir.requestPermission({ mode: "readwrite" })) !== "granted") return void (msgEl.textContent = tr("err.noaccess"));
    folder = dir;
    const done = await updateIndex(dir, (index) => {
      const entry = index[p.id];
      if (!entry) return null;
      const kept = (entry.tags || []).filter((t) => !isLaterTag(t));
      const on = kept.length < (entry.tags || []).length;
      if (!on) {
        const used = new Set(Object.values(index).flatMap((e) => (e.tags || []).filter(isLaterTag)).map((t) => t.toLowerCase()));
        const mine = tr("today.later.tag");
        const name = used.has(mine.toLowerCase()) ? mine : LATER_TAGS.find((t) => used.has(t.toLowerCase())) || mine;
        kept.push(name);
      }
      if (kept.length) entry.tags = kept;
      else delete entry.tags;
      touch(entry);
      return { on: !on, info: laterInfo(entry) };
    });
    if (!done) return void (msgEl.textContent = tr("tags.notinindex"));
    if (done.on) laterEntries.set(p.id, done.info);
    else laterEntries.delete(p.id);
    render(); // (the rows stay where they are; only the marks change)
  } catch (e) {
    msgEl.textContent = tr("err.generic", { msg: e.message });
  } finally {
    laterBusy = false;
  }
}

// The list itself, in the table of this page: the library's papers with the tag, the newest saved first. Abstracts are not
// kept in the library: one seen on this page is shown, otherwise the window says so.
async function openLater() {
  for (const p of papers) if (p.abstract) knownAbstracts.set(p.id, p.abstract);
  const list = [...laterEntries].sort((a, b) => (b[1].added || "").localeCompare(a[1].added || "")).map(([id, e]) => ({
    id, title: e.title, authors: e.authors.slice(0, 6), names: e.authors.slice(0, 100), authorCount: e.authorCount || e.authors.length,
    abstract: knownAbstracts.get(id) || "", published: e.added || "", categories: [], primary: "", later: true,
  }));
  chosen = null;
  await showKept({ later: true, date: LATER_KEY, categories, announced: { later: true }, papers: list });
}
const inLater = () => !!(viewing && viewing.later);

// How many papers of the library carry this name (in any of its spellings).
function inLibraryBy(name) {
  const parts = nameParts(name);
  let n = 0;
  for (const a of authorsInLibrary.values()) if (sameParts(a.parts, parts)) n += a.n;
  return n;
}

let aiStale = false;
let lockedFolder = null; // the papers folder, while this page may not read it yet
let followsProblem = "";

// ---- relevance ----
// The level of a paper: the user's answer about it, else the AI's score; "" when there is neither.
const LEVEL_OF_ANSWER = { interested: "high", some: "medium", not: "low" };
function levelOf(p) {
  if (!ai || !ai.profile) return "";
  const mine = ai.profile.feedback[p.id];
  if (mine) return LEVEL_OF_ANSWER[mine.v];
  return ai.scores[p.id] ? relevanceLevel(ai.scores[p.id].s) : "";
}
const byRelevance = () => sortMode === "relevance" && !!(ai && ai.profile);
const LEVEL_SORT = { high: 3, medium: 2, low: 1, "": 0 };
const relevanceOrder = (list) => list.slice().sort((a, b) => LEVEL_SORT[levelOf(b)] - LEVEL_SORT[levelOf(a)] ||
  ((ai.scores[b.id] || {}).s || 0) - ((ai.scores[a.id] || {}).s || 0) || (b.published || "").localeCompare(a.published || ""));

const MARKS = { high: '<circle cx="6" cy="6" r="5"/><circle cx="6" cy="6" r="1.8" fill="currentColor"/>', medium: '<circle cx="6" cy="6" r="4.5"/>', low: '<path d="M6 2.2 10.3 9.8H1.7z"/>' };
function svgOf(inner, size) {
  const t = document.createElement("template");
  t.innerHTML = '<svg viewBox="0 0 ' + size + " " + size + '" aria-hidden="true">' + inner + "</svg>"; // fixed markup of this file
  return t.content.firstChild;
}
function levelMark(level) {
  const m = node("span", "lv " + (level || "none"));
  if (level) {
    m.append(svgOf(MARKS[level], 12));
    m.title = tr({ high: "today.level.high.tip", medium: "today.level.medium.tip", low: "today.level.low.tip" }[level]);
  }
  return m;
}

// ---- the left column ----
function sideItem(label, n, on, click, cls) {
  const b = node("button", "side-item" + (on ? " on" : "") + (cls ? " " + cls : ""));
  b.append(node("span", "name", label), node("span", "n", n === null ? "" : String(n)));
  b.onclick = click;
  return b;
}

function setOrder(mode) {
  if (inLater()) { // (the order is of today's list: back to it)
    sortMode = mode;
    try {
      localStorage.setItem("todaySort", mode);
    } catch (e) {}
    return void load(false);
  }
  sortMode = mode;
  rearrange();
  try {
    localStorage.setItem("todaySort", mode);
  } catch (e) {}
  render();
}

function renderSide() {
  const top = sideEl.scrollTop;
  sideEl.textContent = "";
  sideEl.append(node("h3", "", tr("today.order").replace(/\s*[:\uff1a]\s*$/, "")));
  if (ai && ai.profile && !aiStale) sideEl.append(sideItem(tr("today.order.relevance"), null, byRelevance(), () => setOrder("relevance"), "order-relevance"));
  sideEl.append(sideItem(tr("today.order.newest"), null, !byRelevance(), () => setOrder("newest"), "order-newest"));
  renderRank();
  sideEl.append(node("h3", "", tr("follow.heading")));
  const who = sideItem(tr("follow.list"), followedKeys(follows).size, false, () => people(true), "follow-open");
  who.prepend(node("span", "star", "★"));
  sideEl.append(who);
  if (lockedFolder && !(ai && ai.needsAccess)) { // (with AI on, the button of the ranking asks for the same access)
    sideEl.append(node("p", "side-note", tr("follow.access")));
    const allow = node("button", "mini allow folder-allow", tr("today.rank.allow"));
    allow.onclick = async () => {
      if ((await lockedFolder.requestPermission({ mode: "readwrite" })) !== "granted") return;
      await loadLibrary();
      await loadAi();
      rearrange();
      render();
    };
    sideEl.append(allow);
  }
  if (followsProblem) sideEl.append(node("p", "side-note follow-problem", tr("follow.readfail", { msg: followsProblem })));
  if (folder && !lockedFolder) { // (the list is the library's: shown once the folder can be read)
    sideEl.append(node("h3", "", tr("today.later.heading")));
    const later = sideItem(tr("today.later.tag"), laterEntries.size, inLater(), () => (inLater() ? load(false) : openLater()), "later-open");
    sideEl.append(later);
  }
  if (categories.length > 1 && !inLater()) {
    sideEl.append(node("h3", "", tr("today.categories")));
    for (const cat of ["", ...categories]) {
      sideEl.append(sideItem(cat || tr("today.all"), papers.filter((p) => inCategory(p, cat)).length, filter === cat, () => {
        filter = cat;
        rearrange();
        render();
      }, "category"));
    }
  }
  sideEl.scrollTop = top;
}

// The AI part of the order: why it cannot be used yet, or the rank button, Cancel and the queue.
function renderRank() {
  if (aiStale) {
    const p = node("p", "side-note ai-stale", tr("today.ai.stale") + " ");
    const link = node("a", "", tr("lib.settings"));
    link.href = "options.html";
    p.append(link);
    return void sideEl.append(p);
  }
  if (!ai) return;
  const note = (text) => sideEl.append(node("p", "side-note", text));
  if (!ai.dir) return note(tr("today.rank.nofolder"));
  if (ai.needsAccess) {
    note(tr("today.rank.access"));
    const allow = node("button", "mini allow", tr("today.rank.allow"));
    allow.onclick = async () => {
      if ((await ai.dir.requestPermission({ mode: "readwrite" })) !== "granted") return;
      await loadAi();
      await loadLibrary();
      rearrange();
      render();
    };
    return sideEl.append(allow);
  }
  if (!ai.profile) {
    const p = node("p", "side-note", tr("today.rank.noprofile") + " ");
    const link = node("a", "", tr("lib.settings"));
    link.href = "options.html";
    p.append(link);
    return sideEl.append(p);
  }
  const date = shownDate();
  const waiting = rankQueue.find((q) => q.date === date);
  if (ranking) { // (whichever day is shown: the button says which day it would stop)
    const cancel = node("button", "rank-cancel", ranking.item.date === date ? tr("common.cancel") : tr("today.rank.cancel.day", { date: dayLabel(ranking.item.date) }));
    cancel.onclick = () => ranking.job.cancel();
    sideEl.append(cancel);
  }
  if (byRelevance() && !(ranking && ranking.item.date === date) && !waiting) {
    // The whole announcement of the day shown, whatever the filter shows; or, when everything is scored, the papers
    // another model scored. The button says what it costs before it is pressed; pressing it is the consent. While
    // another day is being ranked, pressing it puts this day in the queue.
    let todo = papersToRank(papers, ai.scores);
    const again = !todo.length ? papersToRerank(papers, ai.scores, ai.settings.model || "") : [];
    if (again.length) todo = again;
    if (todo.length) {
      const prompt = buildRankPrompt({ profile: ai.profile, papers: todo, level: ai.form.levelRank });
      const estimate = estimateRun(prompt, rankOutputTokens(todo.length), aiCommandOf(ai.settings));
      const est = ai.settings.showEstimate;
      const vars = { n: todo.length, tokens: shortTokens(estimate.total), model: modelAndEffort().model };
      const [label, plain] = ranking ? ["today.rank.queue.button", "today.rank.queue.button.plain"] : again.length ? ["today.rerank.button", "today.rerank.button.plain"] : ["today.rank.button", "today.rank.button.plain"];
      const btn = node("button", "rank-btn", tr(est ? label : plain, vars) + aiTimeSuffix("rank", prompt));
      const tips = again.length ? ["today.rerank.tip", "today.rerank.tip.plain"] : ["today.rank.tip", "today.rank.tip.plain"];
      btn.title = tr(est ? tips[0] : tips[1], { ...vars, tokens: estimate.total.toLocaleString() }) + (ranking ? " " + tr("today.rank.queue.tip") : ""); // (the details: nothing is sent before the click)
      if (again.length) btn.addEventListener("click", (event) => rankClick(event, todo, estimate.total, true));
      else btn.addEventListener("click", (event) => rankClick(event, todo, estimate.total, false));
      btn.disabled = !!asking;
      sideEl.append(btn);
    }
  }
  if (rankQueue.length) sideEl.append(queueRow());
}

// The days waiting in the queue, each with its estimate and a way to take it out.
function queueRow() {
  const row = node("div", "rank-queue");
  row.append(node("p", "side-note", tr("today.rank.queued")));
  for (const q of rankQueue) {
    const label = tr(ai.settings.showEstimate ? "today.rank.queued.item" : "today.rank.queued.item.plain", { date: dayLabel(q.date), n: q.todo.length, tokens: shortTokens(q.tokens) });
    const chip = node("button", "mini", label + " ×");
    chip.title = tr("today.rank.queued.remove");
    chip.onclick = () => {
      rankQueue = rankQueue.filter((x) => x !== q);
      render();
    };
    row.append(chip);
  }
  return row;
}

// ---- the calendar of announcement days ----
const calendarDate = (d) => d.toISOString().slice(0, 10);
const atNoon = (date) => new Date(date + "T12:00:00Z");
const calendarDays = () => (latestDate ? [latestDate, ...earlierWeekdays(latestDate, historyDays - 1)] : []);
let calendarKept = [];

async function chooseDay(date) {
  placeRestored = true; // (a day chosen by the user is not replaced by the one remembered)
  if (date === shownDate() && papers.length) return;
  chosen = null;
  if (date === latestDate) { // (kept: shown; not kept: asked, the user has clicked it)
    let cache = null;
    try {
      cache = readCache((await chrome.storage.local.get("todayCache")).todayCache);
    } catch (e) {}
    return load(!(cache && sameCats(cache.categories, categories)));
  }
  const kept = (await getHistory()).find((h) => h.date === date && sameCats(h.categories, categories));
  return kept ? showKept(kept) : fetchDay(date); // (a day not kept yet is fetched once)
}

// Monday to Friday, from the week of the oldest day offered to the week of the latest. The first cell of a month says the
// month. Filled: the list is here; dashed: not fetched yet; struck through: an arXiv holiday; a dot: ranked.
async function renderDays() {
  calendarKept = (await getHistory()).filter((h) => sameCats(h.categories, categories));
  const days = calendarDays();
  calendarEl.textContent = "";
  calendarEl.hidden = !days.length;
  if (!days.length) return;
  const offered = new Set(days);
  const kept = new Map(calendarKept.map((h) => [h.date, h]));
  const scores = (ai && ai.scores) || {};
  const grid = node("div", "month");
  const weekday = new Intl.DateTimeFormat(locale(), { weekday: "narrow", timeZone: "UTC" });
  for (let i = 0; i < 5; i++) grid.append(node("span", "wd", weekday.format(new Date(Date.UTC(2024, 0, 1 + i, 12)))));
  const monday = (date) => {
    const d = atNoon(date);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d;
  };
  const end = monday(days[0]);
  end.setUTCDate(end.getUTCDate() + 4);
  let month = -1;
  for (let d = monday(days[days.length - 1]); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const date = calendarDate(d);
    const label = d.getUTCMonth() !== month ? d.getUTCMonth() + 1 + "/" + d.getUTCDate() : String(d.getUTCDate());
    month = d.getUTCMonth();
    const holiday = ARXIV_HOLIDAYS.has(date);
    const here = date === latestDate || kept.has(date);
    const list = date === latestDate && !viewing ? papers : kept.has(date) ? kept.get(date).papers : [];
    const ranked = list.some((p) => p.latest && scores[p.id]);
    const cls = "day " + (d.getUTCMonth() === atNoon(days[0]).getUTCMonth() ? "cur-month" : "prev-month") +
      (date === shownDate() ? " on" : "") + (ranked ? " ranked" : "") + (offered.has(date) && !here ? " unread" : "") + (holiday ? " holiday" : "") + (offered.has(date) ? "" : " out");
    const cell = node(offered.has(date) ? "button" : "span", cls, label);
    cell.dataset.date = date;
    const parts = [dayLabel(date)];
    if (holiday) parts.push(tr("today.cal.holiday.tip"));
    if (offered.has(date)) parts.push(tr(here ? "today.cal.here.tip" : "today.cal.unread.tip"));
    if (ranked) parts.push(tr("today.cal.ranked"));
    cell.title = parts.join(" — ");
    if (offered.has(date)) cell.onclick = () => chooseDay(date);
    grid.append(cell);
  }
  const legend = node("div", "legend");
  for (const [kind, key] of [["got", "today.cal.here"], ["unread", "today.cal.unread"], ["holiday", "today.cal.holiday"], ["ranked", "today.cal.ranked"]]) {
    const item = node("span");
    item.append(node("i", kind), tr(key));
    legend.append(item);
  }
  calendarEl.append(node("h3", "", tr("today.cal.heading")), grid, legend);
}

// The moment of arXiv's deadline (14:00 US Eastern time) on a date.
const deadlineOn = (date) => easternMoment(date, ARXIV_DEADLINE_HOUR);

// A kept list is fresh until the next announcement has been made and the feed has had time to show it.
function cacheIsFresh(cache, now) {
  if (!cache || cache.v !== 3 || !(cache.time <= now)) return false; // (a clock set back: fetch again)
  if (cache.announced && (cache.announced.estimated || cache.announced.approx) && now - cache.time >= ESTIMATE_CACHE_MS) return false;
  if (!(cache.time >= announcedAt(lastAnnouncedDate(now - FEED_MARGIN_MS)) + FEED_MARGIN_MS)) return false;
  // arXiv renews its feed about four hours after announcing: a list made in between still has the previous day's date. It is
  // looked at again after half an hour (and on a holiday with no announcement, again and again at that pace).
  const date = cache.announced && cache.announced.date;
  return !(date && date < lastAnnouncedDate(now - FEED_MARGIN_MS) && now - cache.time >= FEED_MARGIN_MS);
}

// The submission window of the announcement dated `date`: from the deadline two weekdays before to the deadline on the
// weekday before (e.g. Tuesday's announcement: Friday 14:00 to Monday 14:00 US Eastern time).
function announcementWindow(date) {
  const [before] = earlierWeekdays(date, 1);
  const [beforeThat] = earlierWeekdays(before, 1);
  return { from: deadlineOn(beforeThat), to: deadlineOn(before) };
}

// One announcement day asked from the API by submission time (no other kind of request). A paper whose primary category
// is followed counts as new, others as cross-lists. Used for the earlier days that are not kept, and for the latest
// announcement when the feed cannot be read.
async function announcementFromApi(date) {
  const { from, to } = announcementWindow(date);
  let list = [];
  for (let page = 0; page < DAY_MAX_PAGES; page++) {
    const got = parseArxivListing(await get(arxivSubmittedUrl(categories, from, to, page * DAY_PAGE, DAY_PAGE)));
    list = addUnseen(list, got);
    if (got.length < DAY_PAGE) break;
  }
  const followed = (c) => categories.some((f) => c === f || (ARXIV_ARCHIVES_WITH_SUBJECTS.includes(f) && c.startsWith(f + ".")));
  const items = list.filter((p) => Date.parse(p.published) >= from && Date.parse(p.published) < to)
    .map((p) => ({ ...p, published: date + "T00:00:00Z", latest: true, announce: followed(p.primary) ? "new" : "cross" }))
    .sort((a, b) => (a.announce === "cross") - (b.announce === "cross"));
  return {
    date, categories,
    announced: { date, new: items.filter((p) => p.announce === "new").length, cross: items.filter((p) => p.announce === "cross").length, replace: 0, approx: true },
    papers: items,
  };
}

// An earlier announcement day that is not kept: fetched once, then kept like the others.
let fetchingDay = false;
async function fetchDay(date) {
  if (fetchingDay) return;
  if (loadingNow) return void (msgEl.textContent = tr("today.wait")); // (one request at a time: today's list is being asked for)
  fetchingDay = true;
  msgEl.textContent = "";
  const loading = showLoading(false);
  loading.querySelector("p").textContent = tr("today.days.fetching", { date: dayLabel(date) });
  try {
    const entry = await withBusy(tr("busy.fetching"), () => announcementFromApi(date));
    // (a day with nothing in it is shown but not kept: arXiv may just have answered with an empty page, and a kept empty day
    // could never be asked for again)
    if (entry.papers.length) await keepEntry(entry);
    await showKept(entry);
    if (!entry.papers.length) msgEl.textContent = tr(ARXIV_HOLIDAYS.has(date) ? "today.day.holiday" : "today.day.empty", { date: dayLabel(date) });
  } catch (e) {
    if (e && (e.status === 403 || e.status === 429 || e.status === 503)) cooldownUntil = Date.now() + (e.rateLimited ? LIMITED_COOLDOWN_MS : COOLDOWN_MS);
    await renderFailed(date, e, () => fetchDay(date));
  } finally {
    fetchingDay = false;
  }
}

// Show a kept list (no request to arXiv).
async function showKept(entry) {
  viewing = entry;
  ({ papers, announced } = entry);
  canLoadMore = false;
  apiOffset = 0;
  filter = "";
  updatedEl.textContent = "";
  rearrange();
  await renderDays();
  render();
  listEl.scrollTop = 0;
}

// The latest announcement: from the feed if it lists anything, otherwise from submission times.
async function fetchToday() {
  let feed = null;
  try {
    feed = parseArxivFeed(await arxivFeedText(categories));
  } catch (e) {
    // A refusal, a request to slow down, or no answer at all comes from the same server as the API: asking it again at once
    // would only repeat it (and be one more request to a server that asks for fewer). Anything else (an answer that is not a
    // feed): the announcement already made is asked from the API by its submission window, under its own date.
    if (e.status === 403 || e.status === 429 || e.status === 503 || e.unreachable) throw e;
    const entry = await announcementFromApi(lastAnnouncedDate(Date.now()));
    return { papers: entry.papers, more: false, apiOffset: 0, announced: entry.announced };
  }
  const announced = feed ? feed.items.filter((i) => i.type === "new" || i.type === "cross") : [];
  const ids = [...new Set(announced.map((i) => i.id))];
  const count = (type) => feed.items.filter((i) => i.type === type).length;
  if (ids.length && announced.every((i) => i.title && i.abstract)) {
    // Everything from the feed (arXiv's own order: new submissions, then cross-lists). The feed has no submission time:
    // the announcement date stands in for it.
    const published = (feed.date || new Date().toISOString().slice(0, 10)) + "T00:00:00Z";
    const seen = new Set();
    const list = announced.filter((i) => !seen.has(i.id) && seen.add(i.id)).sort((a, b) => (a.type === "cross") - (b.type === "cross")).map((i) => ({
      id: i.id, version: i.version, title: i.title, authors: i.authors, authorCount: i.authorCount, abstract: i.abstract,
      published, categories: i.categories, primary: i.categories[0] || "", latest: true, announce: i.type,
    }));
    return { papers: list, more: true, apiOffset: 0, announced: { date: feed.date, new: count("new"), cross: count("cross"), replace: count("replace") + count("replace-cross") } };
  }
  if (ids.length) {
    let list = [];
    for (let i = 0; i < ids.length; i += FEED_DETAILS_PER_REQUEST) list = addUnseen(list, parseArxivListing(await get(arxivIdListUrl(ids.slice(i, i + FEED_DETAILS_PER_REQUEST)))));
    return { papers: newestFirst(list).map((p) => ({ ...p, latest: true })), more: true, apiOffset: 0, announced: { date: feed.date, new: count("new"), cross: count("cross"), replace: count("replace") + count("replace-cross") } };
  }
  // The feed answered but lists nothing (its announcement is not in it, which has happened for a whole day): the announcement is
  // asked from the API by its submission window, under the feed's date, marked approximate like the days chosen in the calendar.
  // (Nothing is made up from the newest submissions any more: history 142.) If that gives nothing either, it is said as it is.
  const date = (feed && feed.date) || expectedToday();
  const entry = await announcementFromApi(date);
  if (entry.papers.length) return { papers: entry.papers, more: false, apiOffset: 0, announced: entry.announced };
  const empty = new Error(tr("today.feedempty", { date: dayLabel(date) }));
  empty.empty = true;
  throw empty;
}

// Pages of the API listing until the whole latest announcement is in (or arXiv has no more, or MAX_FIRST_PAGES is reached).
async function fetchBySubmissionTimes() {
  let list = [];
  let more = true;
  for (let page = 0; page < MAX_FIRST_PAGES; page++) {
    const got = await request(list.length, PAGE_SIZE);
    list = addUnseen(list, got);
    if (got.length < PAGE_SIZE) {
      more = false;
      break;
    }
    if (latestAnnouncement(list).complete) break;
  }
  const latest = new Set(latestAnnouncement(list).papers.map((p) => p.id));
  return { papers: list.map((p) => (latest.has(p.id) ? { ...p, latest: true } : p)), more, apiOffset: list.length };
}

async function loadMore() {
  const loading = showLoading(true);
  try {
    await withBusy(tr("busy.fetching"), async () => {
      // (the newest submissions are mostly the announced papers already listed: read on until something is added)
      for (let page = 0, before = papers.length; page < MAX_FIRST_PAGES && papers.length === before && canLoadMore; page++) {
        const more = await request(apiOffset, PAGE_SIZE);
        apiOffset += more.length;
        papers = newestFirst(addUnseen(papers, more));
        canLoadMore = more.length >= PAGE_SIZE;
      }
    });
    rearrange();
    render();
  } catch (e) {
    render(); // (puts the list and its "Load more" button back, so the user can try again)
    msgEl.textContent = tr("today.failed", { msg: e.message });
    offerConnectionCheck();
  }
}

// After a failed load: one button that says where the connection stops (the computer, arXiv's site, arXiv refusing).
function offerConnectionCheck() {
  const button = node("button", "", tr("net.check"));
  button.type = "button";
  button.className = "check-connection";
  button.addEventListener("click", async () => {
    button.disabled = true;
    msgEl.textContent = tr("net.checking");
    try {
      const c = await checkConnection();
      msgEl.textContent = tr(c.verdict) + "  [" + c.lines.join(" / ") + "]";
    } catch (e) {
      msgEl.textContent = tr("err.generic", { msg: e.message });
    }
  });
  msgEl.append(" ", button);
}

// Which of the listed papers are already saved in the library (only if the folder can be read without asking).
async function loadLibrary() {
  try {
    const dir = await loadDir();
    if (!dir) return;
    lockedFolder = (await folderPermission(dir)) !== "granted" ? dir : null;
    if (lockedFolder) return;
    const entries = Object.entries(await readIndex(dir));
    inLibrary = new Set(entries.filter(([, e]) => hasPdf(e)).map(([id]) => id)); // (a paper with only a note is not saved)
    hasNote = new Set(entries.filter(([, e]) => e.note).map(([id]) => id));
    laterEntries = new Map(entries.filter(([, e]) => (hasPdf(e) || e.note) && (e.tags || []).some(isLaterTag)).map(([id, e]) => [id, laterInfo(e)]));
    authorsInLibrary = new Map(); // author key -> { name, n }
    for (const [, e] of entries) {
      for (const name of e.authors || []) {
        const key = authorKey(name);
        const known = authorsInLibrary.get(key) || { name, parts: nameParts(name), n: 0 };
        known.n++;
        authorsInLibrary.set(key, known);
      }
    }
    folder = dir;
    followsProblem = "";
    try {
      follows = await readFollows(dir);
    } catch (e) {
      followsProblem = e.message || e.name; // (said under the list: 0 followed would look like nobody was)
      logProblem("today", e);
    }
  } catch (e) {
    folderProblem(e);
  } // (not essential: the list works without it)
}

// The list is shown without the folder; a folder that does not answer is said below it, once, with the way out.
function folderProblem(e) {
  logProblem("today", e);
  if (e.name !== "StalledError") return;
  const el = document.getElementById("folder-problem");
  showStalled(el, e);
  el.hidden = false;
}

// ---- ordering by relevance (AI) ----
// Read what is needed to show the AI controls. Reading the profile needs the folder; the page never asks for access by itself.
async function loadAi() {
  try {
    const settings = await getAiSettings();
    const os = await aiPlatform();
    // (switched on, but the notice changed since it was agreed to: say so instead of letting the buttons just vanish)
    aiStale = settings.enabled && !aiConsentGiven(settings) && (os === "mac" || os === "linux");
    if (!settings.enabled || !aiConsentGiven(settings) || (os !== "mac" && os !== "linux")) return void (ai = null); // AI off: nothing is shown
    const form = await getProfileSettings();
    const dir = await loadDir();
    // (built aside and set at the end: the list may be drawn while the folder is still being read)
    const next = { settings, form, dir, profile: null, needsAccess: false, stamp: "", scores: {} };
    if (!dir) return void (ai = next);
    if ((await folderPermission(dir)) !== "granted") {
      next.needsAccess = true;
      return void (ai = next);
    }
    next.profile = await readProfile(dir); // reading only
    next.stamp = rankStamp(next.profile, form.levelRank);
    if (next.profile) next.scores = await getScores(next.stamp);
    translations = await getTranslations();
    ai = next;
  } catch (e) {
    ai = null; // not essential: the list works without it
    folderProblem(e);
  }
}

// The model (by its name from the last check of the command, when known) and the effort, for "Ranking with the AI (...)".
function modelAndEffort() {
  const s = ai.settings;
  const known = ((s.status && s.status.models) || []).find((m) => m.id === s.model);
  return { model: s.model ? (known && known.name) || s.model : tr("today.rank.default.model"), effort: s.effort || tr("today.rank.default.effort") };
}
const rankingLabel = (date) => tr("today.rank.working.with", { ...modelAndEffort(), date: dayLabel(date) });
const shownDate = () => (viewing ? viewing.date : latestDate);
// What a queued request was agreed for: if any of it changes before it starts, it is not sent.
const rankUsing = () => JSON.stringify([ai && ai.stamp, aiCommandOf(ai.settings), ai.settings.model, ai.settings.effort, ai.settings.path]);

// One of the places on this page that spend quota: a click on the rank button. The click is kept with the request (one
// click, one run): it starts at once, or after the day being ranked now.
async function rankClick(event, todo, tokens, again) {
  if (asking) return;
  const item = { date: shownDate(), todo, tokens, again, click: aiClick(event), using: rankUsing(), stamp: ai.stamp };
  if (ranking) {
    if (ranking.item.date !== item.date && !rankQueue.some((q) => q.date === item.date)) rankQueue.push(item);
    render();
    return;
  }
  await startRank(item);
}

// Send one request; when it is done, the next of the queue. A failure or Cancel empties the queue: nothing is retried,
// and nothing is started after something went wrong.
async function startRank(item) {
  // (papers scored since the click, e.g. cross-listed on two days, are not sent again: never more than was agreed)
  const todo = item.again ? item.todo : item.todo.filter((p) => !ai.scores[p.id]);
  if (!todo.length) return startNextRank("");
  const prompt = buildRankPrompt({ profile: ai.profile, papers: todo, level: ai.form.levelRank });
  const job = aiRun(item.click, { kind: "rank", items: todo.length, prompt, schema: RANK_ANSWER_SCHEMA, timeout: 240 });
  ranking = { job, item, since: Date.now() };
  render();
  const busy = startBusy(rankingLabel(item.date) + aiTimeSuffix("rank", prompt));
  let note = "", ok = false;
  try {
    const reply = await job.promise;
    const scores = parseRankAnswer(reply.result, todo.map((p) => p.id));
    const saved = await saveScores(item.stamp, scores, Date.now(), JSON.parse(item.using)[2] || ""); // (the model it was asked with)
    if (ai && item.stamp === ai.stamp) ai.scores = saved;
    rearrange(); // (a ranking just asked for is meant to be seen)
    const missing = todo.length - scores.size;
    note = tr("today.rank.done", { date: dayLabel(item.date), n: scores.size, tokens: reply.tokens.toLocaleString() }) + (missing ? tr("today.rank.missing", { n: missing }) : "");
    ok = true;
  } catch (e) {
    note = dayLabel(item.date) + ": " + e.message;
  }
  endBusy(busy);
  ranking = null;
  if (!ok && rankQueue.length) {
    note += " " + tr("today.rank.queue.dropped", { n: rankQueue.length });
    rankQueue = [];
  }
  await startNextRank(note);
}

async function startNextRank(note) {
  let next = rankQueue.shift();
  if (next && (!ai || !ai.profile || next.using !== rankUsing())) {
    note += " " + tr("today.rank.queue.changed");
    rankQueue = [];
    next = null;
  }
  render();
  msgEl.textContent = note.trim();
  if (next) await startRank(next);
}

// Leaving the page while something runs or waits asks first (ai.js).
window.aiPendingRuns = () => (ranking ? 1 : 0) + rankQueue.length + (asking ? 1 : 0);


// ---- Translating an abstract (into the language of the AI's texts) ----
// A click on "Translate": the other place on this page that spends quota.
async function translateClick(event, paper, lang, prompt) {
  if (ranking || asking) return;
  const job = aiRun(aiClick(event), { kind: "translation", items: 1, prompt, schema: TRANSLATE_ANSWER_SCHEMA, timeout: 120 });
  asking = { id: paper.id, job, since: Date.now(), kind: "translate" };
  render();
  const busy = startBusy(tr("translate.working", modelAndEffort()) + aiTimeSuffix("translation", prompt));
  let note = "";
  try {
    const reply = await job.promise;
    const text = parseTranslateAnswer(reply.result);
    if (!text) note = tr("reason.empty");
    else {
      const t = { text, at: new Date().toISOString(), model: (reply.models || [])[0] || ai.settings.model || aiCommandOf(ai.settings) };
      translations = await saveTranslation(paper.id, lang, t);
      japanese = true;
      try {
        if (ai.dir) await writeTranslationsToNote(ai.dir, paper.id, { [lang]: t }); // (only if the paper has a note)
      } catch (e) {} // kept in the browser anyway
      note = tr("reason.done", { tokens: reply.tokens.toLocaleString() });
    }
  } catch (e) {
    note = e.message;
  } finally {
    endBusy(busy);
    asking = null;
    render();
    msgEl.textContent = note;
  }
}

// "Add to library and open": open.html saves the paper (unless it is saved) and shows it, in a tab of its own; it tells
// this page, which ticks the row. Title and authors go along: if arXiv's API does not answer, the entry still gets them.
function addOpenUrl(p) {
  const about = "&title=" + encodeURIComponent(p.title || "") + "&authors=" + encodeURIComponent(JSON.stringify(p.authors || [])) + "&n=" + (p.authorCount || 0);
  return "open.html?id=" + encodeURIComponent(p.id) + (p.version ? "&v=" + p.version : "") + about;
}
function nowAdding(id) {
  setTimeout(() => { // (after the click has opened its tab)
    if (inLibrary.has(id)) return;
    adding.add(id);
    render();
    setTimeout(() => adding.delete(id) && render(), 120000); // (a saving that never answers frees the button)
  }, 0);
}

// ---- the window ----
const OPS = {
  add: '<path d="M8 3v10M3 8h10"/>', library: '<path d="M3 2.5h2.5v11H3zM7 2.5h2.5v11H7zM11 3l2.4-.4 1.6 10.6-2.4.4z"/>', pdf: '<path d="M4 1.5h5.5l3 3v10H4zM9.5 1.5v3h3"/>',
  translate: '<path d="M2 4h7M5.5 2.5V4M7.5 4c-.6 3-2.6 5-5 6M3.5 6.5c1 1.6 2.4 2.8 4.2 3.6M8.5 14l2.8-7 2.8 7M9.4 12h3.8"/>',
  note: '<path d="M3 13.2l.6-3L11 2.8a1.4 1.4 0 0 1 2 2l-7.4 7.4zM9.8 4l2 2"/>',
  later: '<path d="M4 2.5h8v11L8 10.6 4 13.5z"/>',
};
function operation(tag, icon, label, cls, key) {
  const b = node(tag, "op" + (cls ? " " + cls : ""));
  b.append(svgOf(OPS[icon], 16), node("span", "", label));
  if (key) b.append(node("kbd", "", key));
  return b;
}

function chosenPaper() {
  return papers.find((p) => p.id === chosen);
}

const translationOf = (p) => (ai && translations[p.id] && translations[p.id][aiOutputLang(ai.settings)]) || null;

// "Translate (~0.6k)" (asks the AI), "translating... Cancel", or nothing: a kept translation has its switch at the top.
function translateButton(p) {
  if (!ai || !p.abstract || aiOutputLang(ai.settings) === "en" || translationOf(p)) return null; // (abstracts are in English)
  if (asking && asking.id === p.id) {
    const cancel = node("button", "op busy-op", tr("common.cancel"));
    cancel.onclick = () => asking && asking.job.cancel();
    const status = node("p", "side-note", tr("translate.working", modelAndEffort()));
    status.append(elapsedSpan(asking.since));
    const box = node("div");
    box.append(status, cancel);
    return box;
  }
  const lang = aiOutputLang(ai.settings);
  const vars = { lang: languageLabel(lang) };
  const prompt = buildTranslatePrompt({ text: p.abstract, lang });
  const tokens = estimateRun(prompt, translateOutputTokens(p.abstract), aiCommandOf(ai.settings)).total;
  const b = operation("button", "translate", tr(ai.settings.showEstimate ? "today.translate.button.est" : "today.translate.button", { ...vars, tokens: shortTokens(tokens) }) + aiTimeSuffix("translation", prompt), "translate");
  b.title = ai.settings.showEstimate ? tr("today.translate.tip", { tokens: tokens.toLocaleString() }) : tr("today.translate.tip.plain");
  b.disabled = !!(asking || ranking);
  b.addEventListener("click", (event) => translateClick(event, p, lang, prompt));
  return b;
}

// Original and translation are exchanged, never shown one under the other (no quota).
function language(translated) {
  japanese = translated;
  renderPane();
  bodyEl.scrollTop = 0;
}

// "Does this interest you?": saved in the profile file; its mark changes at once (the row stays) and the next ranking is told.
async function rate(paper, value) {
  try {
    if ((await ai.dir.requestPermission({ mode: "readwrite" })) !== "granted") return void (msgEl.textContent = tr("err.noaccess"));
    const feedback = await setReaction(ai.dir, paper, value);
    if (feedback) ai.profile = { ...ai.profile, feedback };
    render();
  } catch (e) {
    msgEl.textContent = e.message;
  }
}

function renderPane() {
  const p = chosenPaper();
  paneEl.hidden = !papers.length;
  headEl.textContent = bodyEl.textContent = actsEl.textContent = rateEl.textContent = "";
  if (!p) {
    bodyEl.append(node("p", "side-note", tr("today.none")));
    return;
  }
  const title = node("h2");
  title.append(textWithMath(p.title));
  const who = node("div", "who");
  const followed = followMatcher(follows);
  for (const name of allNames(p).slice(0, 100)) {
    const on = followed(name);
    const b = node("button", "author" + (on ? " followed" : ""), (on ? "★" : "") + name);
    const known = inLibraryBy(name);
    b.title = tr(on ? "follow.stop" : "follow.start") + (known ? " (" + tr("follow.inlibrary", { n: known }) + ")" : "");
    b.onclick = () => follow(name, !on);
    who.append(b);
  }
  if (p.authorCount > allNames(p).length) who.append(node("span", "more", tr("follow.others", { n: p.authorCount - allNames(p).length })));
  headEl.append(title, who);

  const translation = translationOf(p);
  const translated = !!translation && japanese;
  if (translation) {
    const lang = node("span", "lang");
    for (const [on, key] of [[false, "today.original"], [true, "today.translated"]]) {
      const b = node("button", on === translated ? "on" : "", tr(key));
      b.onclick = () => language(on);
      lang.append(b);
    }
    lang.title = tr("today.lang.tip");
    headEl.prepend(lang);
  }
  const abstract = node("p", "abstract" + (p.abstract ? "" : " none"));
  if (p.abstract || !p.later) abstract.append(textWithMath(translated ? translation.text : p.abstract));
  else abstract.textContent = tr("today.later.noabstract"); // (the library keeps no abstracts)
  bodyEl.append(abstract);
  if (shownInPane !== p.id) {
    bodyEl.scrollTop = 0;
    shownInPane = p.id;
  }

  const saved = inLibrary.has(p.id);
  const main = operation("a", saved ? "pdf" : "add", tr(saved ? "today.pdf" : adding.has(p.id) ? "today.adding" : "today.addopen"), "primary " + (saved ? "pdf" : "add"), saved ? "" : "S");
  main.href = saved ? "open.html?id=" + encodeURIComponent(p.id) + "&local=1" : addOpenUrl(p);
  main.target = "_blank";
  main.title = tr(saved ? "today.pdf.saved.tip" : "today.addopen.tip");
  if (!saved) main.addEventListener("click", () => nowAdding(p.id));
  actsEl.append(main);
  // (in this tab; greyed while there is nothing of the paper in the library: neither a PDF nor a note)
  const there = saved || hasNote.has(p.id);
  const lib = operation(there ? "a" : "button", "library", tr("today.openlib"), "openlib");
  if (there) lib.href = "library.html?highlight=" + encodeURIComponent(p.id);
  else lib.disabled = true;
  lib.title = tr(there ? "today.inlibrary.tip" : "today.openlib.none");
  actsEl.append(lib);
  const marked = laterEntries.has(p.id);
  const later = operation("button", "later", tr(marked ? "today.later.remove" : "today.later.add"), "later" + (marked ? " on" : ""), there ? "L" : "");
  later.type = "button";
  later.disabled = !there || laterBusy;
  later.title = tr(there ? "today.later.tip" : "today.later.none", { tag: tr("today.later.tag") });
  if (there) later.addEventListener("click", () => toggleLater(p));
  actsEl.append(later);
  const translate = translateButton(p);
  if (translate) actsEl.append(translate);
  const note = operation("a", "note", tr(hasNote.has(p.id) ? "today.note.open" : "paper.note.add"), "note");
  note.href = "note.html?id=" + encodeURIComponent(p.id) + (hasNote.has(p.id) || inLibrary.has(p.id) ? "" : "&new=1");
  note.title = tr(hasNote.has(p.id) || inLibrary.has(p.id) ? "paper.note.add.tip" : "today.note.new.tip");
  actsEl.append(note);

  if (ai && ai.profile) {
    const mine = ai.profile.feedback[p.id];
    rateEl.append(node("span", "cap", tr("today.rate")));
    for (const [value, level, key] of [["interested", "high", "today.rate.yes"], ["some", "medium", "today.rate.some"], ["not", "low", "today.rate.no"]]) {
      const on = !!(mine && mine.v === value);
      const b = node("button", on ? "on" : "");
      b.setAttribute("aria-pressed", String(on));
      b.title = tr("today.react.tip");
      b.append(levelMark(level), node("span", "", tr(key)));
      b.onclick = () => rate(p, on ? null : value);
      rateEl.append(b);
    }
  }
}

// ---- the list ----
function row(p, i) {
  const el = node("div", "row paper" + (i % 2 ? " odd" : "") + (p.id === chosen ? " cur" : ""));
  el.dataset.id = p.id;
  const title = node("div", "titlecell");
  title.append(levelMark(levelOf(p)));
  if (inLibrary.has(p.id)) {
    const saved = node("span", "saved-mark", "✓");
    saved.title = tr("today.inlibrary");
    title.append(saved);
  }
  if (laterEntries.has(p.id) && !inLater()) {
    const mark = node("span", "later-mark");
    mark.append(svgOf(OPS.later, 16));
    mark.title = tr("today.later.tag");
    title.append(mark);
  }
  const t = node("span", "title");
  t.append(textWithMath(p.title));
  t.title = p.title;
  title.insertBefore(t, title.querySelector(".saved-mark")); // (the tick follows the title: the titles start in one line)
  const followed = followMatcher(follows);
  const names = allNames(p);
  const first = [...names].sort((a, b) => followed(b) - followed(a)).slice(0, 4); // (a followed name is never cut off)
  const who = node("div", "authors");
  who.title = names.join(", ");
  first.forEach((a, k) => {
    if (k) who.append(", ");
    who.append(node("span", followed(a) ? "followed" : "", familyName(a)));
  });
  const total = Math.max(p.authorCount || 0, names.length);
  if (total > first.length) who.append(" +" + (total - first.length));
  const number = node(isArxivKey(p.id) ? "a" : "span", "number", p.id);
  if (isArxivKey(p.id)) { // (the library also holds journal and ADS papers: no arXiv page for those)
    number.href = "https://arxiv.org/abs/" + p.id;
    number.target = "_blank";
    number.title = tr("today.abs");
  }
  el.append(title, who, number);
  el.onclick = (e) => {
    if (!e.target.closest("a")) choose(p.id);
  };
  return el;
}

// Choose a paper (the rows are not drawn again).
function choose(id) {
  chosen = id;
  for (const el of listEl.querySelectorAll(".row.paper")) el.classList.toggle("cur", el.dataset.id === id);
  renderPane();
  reveal();
}

function reveal() {
  const el = listEl.querySelector(".row.paper.cur");
  if (el) el.scrollIntoView({ block: "nearest" });
}

// Rows stay where they are while the list is read (history 119): following an author, answering "does it interest
// you?" or saving a paper changes the marks only. The list is arranged again by rearrange(): another day, order or
// category, a new ranking, more papers, "show low relevance", or the page loaded again.
let arranged = null; // { list: [[key, heading, ids, can be folded]], low: papers left out as low relevance }
const rearrange = () => (arranged = null);

function arrangement(shown) {
  if (!arranged) {
    const list = sections(shown).map(([key, heading, items, foldable]) => [key, heading, items.map((p) => p.id), foldable]);
    const low = byRelevance() ? shown.filter((p) => !isFollowed(p) && levelOf(p) === "low").length : 0;
    arranged = { list, low };
  }
  const byId = new Map(shown.map((p) => [p.id, p]));
  return arranged.list.map(([key, heading, ids, foldable]) => [key, heading, ids.map((id) => byId.get(id)).filter(Boolean), foldable]);
}

// [key, heading ("" = none), papers, can be folded]
function sections(shown) {
  if (inLater()) return [["later", "", shown, false]]; // (the list is flat, newest saved first)
  const followed = shown.filter(isFollowed);
  const rest = shown.filter((p) => !isFollowed(p));
  const out = followed.length ? [["follow", tr("follow.list"), byRelevance() ? relevanceOrder(followed) : followed, true]] : [];
  if (byRelevance()) {
    out.push(["relevance", followed.length ? tr("today.others") : "", relevanceOrder(rest).filter((p) => showLow || levelOf(p) !== "low"), false]);
    return out;
  }
  out.push(["new", tr("today.heading.new"), rest.filter((p) => p.announce === "new"), true]);
  out.push(["cross", tr("today.heading.cross"), rest.filter((p) => p.announce === "cross"), true]);
  const older = rest.filter((p) => !p.announce);
  for (const date of [...new Set(older.map((p) => (p.published || "").slice(0, 10)))]) {
    const heading = tr("today.submitted", { date: atNoon(date).toLocaleDateString(locale(), { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) });
    out.push(["on" + date, heading, older.filter((p) => (p.published || "").slice(0, 10) === date), false]);
  }
  return out;
}

function render() {
  renderSide();
  const shown = papers.filter((p) => inCategory(p, filter));
  const top = listEl.scrollTop;
  listEl.textContent = "";
  const visible = [];
  for (const [key, heading, items, foldable] of arrangement(shown)) {
    if (!items.length) continue;
    if (heading) {
      const bar = node(foldable ? "button" : "div", "section day section-" + key);
      if (foldable) {
        bar.append(node("span", "fold", folded[key] ? "▸" : "▾"));
        bar.onclick = () => {
          folded[key] = !folded[key];
          render();
        };
      }
      if (key === "follow") bar.append(node("span", "star", "★"));
      bar.append(node("span", "", heading + (foldable ? " (" + items.length + ")" : "")));
      listEl.append(bar);
    }
    if (!(foldable && folded[key])) {
      items.forEach((p, i) => listEl.append(row(p, i)));
      visible.push(...items);
    }
  }
  const low = arranged.low;
  if (low) {
    const b = node("button", "show-low", tr(showLow ? "today.low.hide" : "today.low.show", { n: low }));
    b.onclick = () => {
      showLow = !showLow;
      rearrange();
      render();
    };
    listEl.append(b);
  }
  if (canLoadMore && !filter) {
    const more = node("button", "show-more", tr("today.loadmore"));
    more.onclick = loadMore;
    listEl.append(more);
  }
  if (!shown.length) listEl.append(node("div", "side-note empty-list", inLater() ? tr("today.later.empty", { tag: tr("today.later.tag") }) : tr("today.none")));
  if (!visible.some((p) => p.id === chosen)) chosen = visible.length ? visible[0].id : null; // a paper is always shown
  for (const el of listEl.querySelectorAll(".row.paper")) el.classList.toggle("cur", el.dataset.id === chosen);
  listEl.scrollTop = top;
  renderPane();
  renderBar(shown, visible);
  renderDays();
  refreshBtn.hidden = false;
}

// The date, large, and how many papers (the details of arXiv's count are its tooltip).
function renderBar(shown, visible) {
  barEl.textContent = "";
  const date = shownDate();
  if (inLater()) barEl.append(node("span", "date", tr("today.later.tag")));
  else if (date) barEl.append(node("span", "date", atNoon(date).toLocaleDateString(locale(), { month: "long", day: "numeric", weekday: "short", timeZone: "UTC" })));
  const count = node("span", "sum", visible.length === shown.length ? tr("today.count", { n: shown.length }) : tr("list.count", { shown: visible.length, total: shown.length }));
  count.title = countLine();
  barEl.append(count);
  if (announced && (announced.estimated || announced.approx)) {
    const approx = node("span", "sum approx", tr("today.estimated"));
    approx.title = countLine();
    barEl.append(approx);
  }
}

// What the list holds: the size of the latest announcement as arXiv counts it, and the older papers loaded on top.
function countLine() {
  const latest = papers.filter((p) => p.latest).length;
  const older = papers.length - latest;
  let line;
  if (inLater()) return tr("today.later.count", { n: papers.length });
  if (announced && announced.date) {
    const date = atNoon(announced.date).toLocaleDateString(locale(), { year: "numeric", month: "short", day: "numeric", weekday: "short", timeZone: "UTC" });
    line = tr("today.count.announced", { n: latest, date, new: announced.new, cross: announced.cross }) + (announced.replace ? tr("today.count.replace", { n: announced.replace }) : "");
    if (announced.approx) line += tr("today.count.approx");
  } else line = tr("today.count.estimated", { n: latest });
  return line + (older ? tr("today.count.older", { n: older }) : "");
}

// ---- the follow list: a window, one author a row ----
let tab = "following";
let findName = "";
let listedNames = []; // the names of the "following" tab as it was opened: an unfollowed one stays until the tab changes

function person(name) {
  const el = node("div", "person");
  const text = node("div", "who-text");
  const sub = node("div", "sub");
  const today = papers.filter((p) => p.latest && allNames(p).some((a) => samePerson(a, name)));
  if (today.length) {
    const t = node("button", "now", tr("follow.today", { n: today.length }));
    t.title = today.map((p) => p.title).join("\n");
    t.onclick = () => {
      closePeople();
      folded.follow = false;
      filter = "";
      rearrange();
      chosen = today[0].id;
      render();
      reveal();
    };
    sub.append(t, " · ");
  }
  const known = inLibraryBy(name);
  sub.append(known ? tr("follow.inlibrary", { n: known }) : tr("follow.notinlibrary"));
  text.append(node("div", "name", name), sub);
  const on = followMatcher(follows)(name);
  const b = node("button", "toggle " + (on ? "following" : "follow"));
  b.append(node("span", "", tr(on ? "follow.following" : "follow.follow")));
  b.setAttribute("data-stop", tr("follow.unfollow"));
  b.onclick = () => follow(name, !on);
  el.append(text, b);
  return el;
}

const byFamily = (a, b) => familyName(a).localeCompare(familyName(b)) || a.localeCompare(b);
function peopleNames() {
  const followed = followMatcher(follows);
  const today = nameMatcher(papers.filter((p) => p.latest).flatMap(allNames));
  const isToday = (name) => today(name);
  let names;
  if (tab === "suggested") { // authors of two or more papers of the library, most first
    names = [...authorsInLibrary.values()].filter((a) => a.n >= 2 && (!followed(a.name) || listedNames.includes(a.name))).sort((a, b) => b.n - a.n).slice(0, 50).map((a) => a.name);
  } else {
    names = listedNames.filter((n) => tab !== "today" || isToday(n)).sort((a, b) => isToday(b) - isToday(a) || byFamily(a, b));
  }
  const q = authorPlain(findName);
  return q ? names.filter((n) => authorPlain(n).includes(q)) : names;
}

function listPeople() {
  const rows = peopleEl.querySelector(".rows");
  const names = peopleNames();
  rows.textContent = "";
  for (const n of names) rows.append(person(n));
  const typed = findName.trim().replace(/\s+/g, " ");
  if (typed && !followMatcher(follows)(typed)) rows.append(person(typed)); // a name that is not there yet
  if (!rows.firstChild) rows.append(node("p", "side-note", tr(tab === "today" ? "follow.none.today" : tab === "suggested" ? "follow.none.suggested" : "follow.none")));
}

// `fresh`: opened or another tab; otherwise only the rows are drawn again after a follow.
function people(fresh) {
  if (fresh) listedNames = followedNames(follows);
  else for (const n of followedNames(follows)) if (!listedNames.includes(n)) listedNames.push(n);
  const old = peopleEl.querySelector(".rows");
  const at = old && !fresh ? old.scrollTop : 0;
  peopleEl.textContent = "";
  peopleEl.hidden = false;
  const box = node("div", "box");
  const head = node("div", "people-head");
  const close = node("button", "close", "×");
  close.title = tr("import.close");
  close.onclick = closePeople;
  head.append(node("b", "", tr("follow.heading")), close);
  const tabs = node("div", "tabs");
  for (const [key, label] of [["following", tr("follow.tab.following", { n: followedKeys(follows).size })], ["today", tr("follow.tab.today")], ["suggested", tr("follow.tab.suggested")]]) {
    const b = node("button", (tab === key ? "on " : "") + "tab-" + key, label);
    b.onclick = () => {
      tab = key;
      people(true);
    };
    tabs.append(b);
  }
  const find = node("input", "find");
  find.type = "search";
  find.placeholder = tr("follow.find");
  find.value = findName;
  find.oninput = () => {
    findName = find.value;
    listPeople();
  };
  const rows = node("div", "rows");
  box.append(head, tabs, find, rows);
  peopleEl.append(box);
  listPeople();
  rows.scrollTop = at;
}

function closePeople() {
  peopleEl.hidden = true;
  findName = "";
}

// ---- keys, the draggable edges ----
document.addEventListener("keydown", (e) => {
  if (!peopleEl.hidden) {
    if (e.key === "Escape") closePeople();
    return;
  }
  const tag = e.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  const p = chosenPaper();
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const ids = [...listEl.querySelectorAll(".row.paper")].map((el) => el.dataset.id);
    if (!ids.length) return;
    e.preventDefault();
    const at = ids.indexOf(chosen);
    choose(ids[at < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]);
  } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const days = calendarDays();
    const now = days.indexOf(shownDate());
    const at = now + (e.key === "ArrowLeft" ? 1 : -1);
    if (now >= 0 && at >= 0 && at < days.length) {
      e.preventDefault();
      chooseDay(days[at]);
    }
  } else if ((e.key === "s" || e.key === "S") && p && !inLibrary.has(p.id) && !adding.has(p.id)) actsEl.querySelector(".op.add")?.click();
  else if ((e.key === "l" || e.key === "L") && p && (inLibrary.has(p.id) || hasNote.has(p.id))) toggleLater(p);
  else if ((e.key === "t" || e.key === "T") && p && translationOf(p)) language(!japanese); // (only exchanges what is there: never asks the AI)
});

// The edge of the left column and the top of the window can be dragged; kept on this computer; double-click: as before.
function draggable(grip, key, css, size, limit, axis) {
  const set = (px) => document.body.style.setProperty(css, px + "px");
  try {
    const kept = Number(localStorage.getItem(key));
    if (kept) set(kept);
  } catch (e) {}
  grip.onpointerdown = (e) => {
    e.preventDefault();
    const from = axis === "x" ? e.clientX : e.clientY;
    const was = size();
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove = (m) => set(limit(axis === "x" ? was + m.clientX - from : was + from - m.clientY));
    grip.onpointerup = grip.onpointercancel = () => {
      grip.onpointermove = null;
      try {
        localStorage.setItem(key, String(size()));
      } catch (err) {}
    };
  };
  grip.ondblclick = () => {
    document.body.style.removeProperty(css);
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  };
}
draggable(document.getElementById("sidegrip"), "todaySide", "--side", () => document.getElementById("side").offsetWidth, (px) => Math.max(200, Math.min(px, 380)), "x");
draggable(document.getElementById("grip"), "todayPane", "--pane", () => paneEl.offsetHeight, (px) => Math.max(170, Math.min(px, window.innerHeight - 240)), "y");
peopleEl.addEventListener("click", (e) => e.target === peopleEl && closePeople());

// ---- coming back: the page is shown as it was left (history 126) ----
const PLACE_KEY = "todayPlace";
let placeRestored = false; // (nothing is written before the kept place has been used)
function savePlace() {
  if (!placeRestored || !papers.length) return;
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify({ day: viewing ? viewing.date : "", latest: latestDate, filter, chosen, scroll: listEl.scrollTop, folded, showLow, sort: sortMode, ids: papers.map((p) => p.id).join(), arranged }));
  } catch (e) {}
}
// The kept place is used as soon as a list is on the screen and the folder has been read (the followed authors and the
// scores decide the order of the rows): not after today's list has been asked for, which can take a minute.
let folderDone = false;
async function maybeRestore() {
  if (placeRestored || !folderDone || !papers.length) return;
  placeRestored = true;
  rearrange();
  render();
  await restorePlace();
}
async function restorePlace() {
  placeRestored = true;
  let was = null;
  try {
    was = JSON.parse(localStorage.getItem(PLACE_KEY) || "null");
  } catch (e) {}
  if (!was || typeof was !== "object") return;
  if (was.day === LATER_KEY) await openLater();
  else if (was.day && was.day !== latestDate) {
    const kept = (await getHistory()).find((h) => h.date === was.day && sameCats(h.categories, categories));
    if (!kept) return;
    await showKept(kept);
  } else if (was.latest !== latestDate) return; // (a new announcement: start from its top)
  filter = categories.includes(was.filter) ? was.filter : "";
  Object.assign(folded, was.folded);
  showLow = !!was.showLow;
  // (the rows stay where they were, as long as the list and the order are the same)
  if (was.arranged && was.sort === sortMode && was.ids === papers.map((p) => p.id).join()) arranged = was.arranged;
  else rearrange();
  chosen = was.chosen;
  render();
  listEl.scrollTop = Number(was.scroll) || 0;
}
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && !loadingNow && noteNewer());
window.addEventListener("pagehide", savePlace);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && savePlace());

// ---- start ----
async function main() {
  await i18nReady;
  showStorageWarning(document.getElementById("storage-warning"));
  syncShared(); // (the categories etc. kept in the papers folder; a change reloads the page, see below)
  historyDays = await getTodayDays();
  msgEl.textContent = tr("busy.loading");
  categories = await getArxivCategories();
  if (!categories.length) {
    msgEl.textContent = "";
    paneEl.hidden = true;
    const empty = node("div", "empty");
    empty.append(node("p", "", tr("today.nocats")));
    const link = node("a", "", tr("lib.settings"));
    link.href = "options.html";
    empty.append(link);
    listEl.append(empty);
    return;
  }
  // arXiv's list never waits for the folder: what needs it ("In library", the AI controls) is added when it answers.
  const listed = load(false);
  const folderRead = (async () => {
    await loadLibrary();
    await loadAi();
    folderDone = true;
    // The AI results kept in the folder (history 148): what another computer made is taken over and shown (the rows stay where they are).
    syncAiCache().then(async (r) => {
      if (r && r.pulled) {
        await loadAi();
        if (papers.length) render();
      }
    });
  })();
  const restore = () => maybeRestore().catch((e) => logProblem("today", e));
  folderRead.then(restore); // (a list already on the screen)
  await listed;
  folderRead.then(restore); // (a list that came later than the folder)
}

refreshBtn.addEventListener("click", () => load(true));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.language) location.reload();
  if (changes.arxivCategories) location.reload(); // changed in Settings
  if (changes.todayDays) getTodayDays().then((n) => { historyDays = n; renderDays(); });
  if (changes.ai || changes.profileSettings) loadAi().then(() => {
    rearrange();
    render();
  }); // (e.g. another model chosen in Settings)
  if (changes.notesChanged) loadLibrary().then(render); // (a note made on the note page)
});
main().catch((e) => {
  logProblem("today", e);
  msgEl.textContent = tr("today.failed", { msg: e.message });
});
