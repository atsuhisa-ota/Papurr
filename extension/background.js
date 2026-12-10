importScripts("i18n.js", "common.js", "open-core.js");

// A PDF link that was clicked (content.js), or a link inside a Papurr page (theme.js): the paper is saved and opened **without a tab
// of Papurr's own** (history 149, 150) when that can be done quietly: the setting "External PDF app" and the folder usable without
// asking. Otherwise (the PDF is to be shown in Chrome, the folder needs a click) the page open.html opens as before, where the user
// sees what is wrong and can act (nothing is changed on the way without them): a link inside a Papurr page is told "not done here" and
// goes on by itself (so that the tab opens just as the link would have opened it); a PDF link of a website gets its tab from here.
// If something goes wrong after the work has begun, the tab opens too. While it works, the toolbar icon shows "..." and the open
// Papurr pages show the message in their status line.
let quietJobs = 0;
const quietKeys = new Set(); // (the same request is not started again while it runs: a second click would download twice)
async function tellPages(message) {
  try {
    await chrome.runtime.sendMessage(message);
  } catch (e) {} // (no Papurr page is open)
}
// The papers folder when it can be used without asking (a folder that does not answer counts as "no": the tab says what is wrong).
async function usableDir() {
  try {
    const dir = await loadDir();
    return dir && (await folderPermission(dir)) === "granted" ? dir : null;
  } catch (e) {
    return null;
  }
}
// Runs work(say) with the signs of a quiet job: the badge, the status line of the open pages, and a keep-alive call every 20 s so
// that the worker is not put to sleep during a long download.
async function withQuietJob(work) {
  await setLanguageFromStorage();
  const id = Math.random().toString(36).slice(2);
  const say = (text) => tellPages({ type: "quiet-status", id, on: true, text });
  quietJobs++;
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  try {
    chrome.action.setBadgeText({ text: "\u2026" });
    chrome.action.setBadgeBackgroundColor({ color: "#6d4cf0" });
    return await work(say);
  } finally {
    clearInterval(keepAlive);
    if (--quietJobs === 0) applyCaptureState();
    tellPages({ type: "quiet-status", id, on: false });
  }
}
// `reply`: for a message that waits for the answer { ok } (a link inside a Papurr page); without it, the tab is made here.
async function quietOpen(req, pageUrl, reply) {
  const openTab = () => chrome.tabs.create({ url: pageUrl });
  let dir = null, viewer = "";
  try {
    const settings = await getOpenSettings();
    viewer = settings.viewer;
    if (settings.openMode === "external") dir = await usableDir();
  } catch (e) {}
  if (!dir) return reply ? reply({ ok: false }) : openTab();
  if (reply) reply({ ok: true });
  const key = JSON.stringify(req);
  if (quietKeys.has(key)) return;
  quietKeys.add(key);
  try {
    await withQuietJob(async (say) => {
      say(tr("open.preparing"));
      const r = await prepareOpen(dir, req, say);
      if (r.added) announceAdded(r.key);
      await markOpened(r.key);
      say(tr("ext.opening"));
      await openExternally(dir, r.handle.name, viewer);
    });
  } catch (e) {
    console.error("Papurr: quiet open failed", e);
    openTab(); // (the user sees what is wrong)
  } finally {
    quietKeys.delete(key);
  }
}
// "Add to library" from a list inside Papurr (INSPIRE results, a dropped link, the legacy Today): saved in the background in any open
// mode, with no tab (a tab made while only the Papurr.app window exists opens a Chrome window that comes forward and leaves the app
// behind). The page is told at once whether this is done here ({ ok: true }); if not (the folder needs a click) it opens open.html
// itself, as before. `show`: the library comes to the front and shows the paper (a drop), else it only reads its list again.
async function quietSave(m, reply) {
  const dir = await usableDir();
  if (!dir) return reply({ ok: false });
  reply({ ok: true });
  const req = { id: m.id, version: m.version || null, title: m.title || "", authors: Array.isArray(m.authors) ? m.authors : [], n: Number(m.n) || 0, save: true };
  const key = JSON.stringify(req);
  if (quietKeys.has(key)) return;
  quietKeys.add(key);
  try {
    await withQuietJob(async (say) => {
      const r = await prepareOpen(dir, req, say);
      announceAdded(r.key, !m.show);
    });
  } catch (e) {
    console.error("Papurr: quiet save failed", e);
    chrome.tabs.create({ url: saveUrl(m, chrome.runtime.getURL("")) }); // (the user sees what is wrong)
  } finally {
    quietKeys.delete(key);
  }
}

// Messages from the content script (a PDF link of a website) and from Papurr's own pages. For a journal PDF the tab the link was
// clicked in is passed along (src): if the publisher refuses the extension's own request, the page of that tab is asked to fetch
// the same PDF (see fetchThroughPage in open-core.js).
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) return;
  const src = sender && sender.tab && Number.isInteger(sender.tab.id) ? sender.tab.id : null;
  if (message.type === "save-quiet" && typeof message.id === "string") {
    quietSave(message, sendResponse);
    return true; // (the answer comes later)
  }
  if (message.type === "open-link" && typeof message.query === "string") { // (a link inside a Papurr page, theme.js)
    const q = new URLSearchParams(message.query);
    let authors = [];
    try {
      authors = JSON.parse(q.get("authors") || "[]").filter((x) => typeof x === "string");
    } catch (e) {}
    quietOpen({ id: q.get("id"), version: q.get("v"), local: q.get("local") === "1", journal: q.get("journal") === "1", doi: q.get("doi"), pdf: q.get("pdf"),
      bibcode: q.get("ads"), title: q.get("title") || "", authors, n: Number(q.get("n")) || 0, src: Number(q.get("src")) || null },
      chrome.runtime.getURL("open.html") + message.query, sendResponse);
    return true;
  }
  if (message.type === "open-journal") {
    let url = chrome.runtime.getURL("open.html") + "?doi=" + encodeURIComponent(message.doi) + "&pdf=" + encodeURIComponent(message.pdf);
    if (src) url += "&src=" + src;
    quietOpen({ doi: String(message.doi || ""), pdf: String(message.pdf || ""), src }, url);
  } else if (message.type === "open-ads") {
    let url = chrome.runtime.getURL("open.html") + "?ads=" + encodeURIComponent(message.bibcode) + "&pdf=" + encodeURIComponent(message.pdf) +
      "&title=" + encodeURIComponent(message.title || "") + "&authors=" + encodeURIComponent(JSON.stringify(message.authors || []));
    if (src) url += "&src=" + src;
    quietOpen({ bibcode: String(message.bibcode || ""), pdf: String(message.pdf || ""), title: message.title || "", authors: Array.isArray(message.authors) ? message.authors : [], src }, url);
  } else if (message.type === "open-paper") {
    let url = chrome.runtime.getURL("open.html") + "?id=" + encodeURIComponent(message.id);
    if (message.version) url += "&v=" + encodeURIComponent(message.version);
    quietOpen({ id: String(message.id || ""), version: message.version || null }, url);
  }
});

// Papurr keeps to one tab (history 126): the toolbar icon and the notification go to a Papurr page that is already open
// instead of making another. (Pages, not popups: a folder picker opened from a popup closes it and can crash the browser.)
const PAPURR_PAGE = /\/(library|library-legacy|today|today-legacy|options|help|note|inspire)\.html/;
async function papurrTabs() {
  try {
    const own = chrome.runtime.getURL("");
    return (await chrome.runtime.getContexts({ contextTypes: ["TAB"] })).filter((c) => c.tabId >= 0 && c.documentUrl.startsWith(own) && PAPURR_PAGE.test(c.documentUrl));
  } catch (e) {
    return []; // (an older Chrome: a new tab, as before)
  }
}
async function bringForward(context, url) {
  await chrome.tabs.update(context.tabId, url ? { active: true, url } : { active: true });
  try {
    await chrome.windows.update(context.windowId, { focused: true });
  } catch (e) {}
}
// The toolbar icon: back to Papurr where it was left; without a Papurr tab, the library.
async function openFromIcon(tab) {
  const open = await papurrTabs();
  const here = open.find((c) => tab && c.windowId === tab.windowId) || open[0];
  if (here) return bringForward(here);
  await chrome.tabs.create({ url: chrome.runtime.getURL("library.html") });
}
// The notification: Today's arXiv, in a tab that shows it already, else in Papurr's tab.
async function openToday() {
  const open = await papurrTabs();
  const today = open.find((c) => /\/today(-legacy)?\.html/.test(c.documentUrl));
  if (today) return bringForward(today);
  const url = chrome.runtime.getURL("today.html");
  if (open[0]) return bringForward(open[0], url);
  await chrome.tabs.create({ url });
}
chrome.action.onClicked.addListener((tab) => openFromIcon(tab));

// Register the link-watching script on exactly the sites in the list that we have permission for.
const SCRIPT_ID = "paper-links";
let syncQueue = Promise.resolve();

function syncScripts() {
  syncQueue = syncQueue.then(async () => {
    const matches = [];
    for (const host of await getSites()) {
      const pattern = "https://" + host + "/*";
      if (await chrome.permissions.contains({ origins: [pattern] })) matches.push(pattern);
    }
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    if (matches.length) {
      await chrome.scripting.registerContentScripts([
        { id: SCRIPT_ID, matches, js: ["content.js"], runAt: "document_start" },
      ]);
    }
  }).catch((e) => console.error("syncScripts failed", e));
  return syncQueue;
}

// Users who customized their site list get newly added publisher sites once (sites they removed stay removed).
// "publisherSitesSeen" remembers which publisher sites have already been offered.
async function addPublisherSites() {
  await syncShared().catch(() => {}); // (first take over the newest list of the other computers, if the folder can be read: the change below is stamped as new)
  const stored = await chrome.storage.local.get(["sites", "publishersAdded", "publisherSitesSeen"]);
  const seen = stored.publisherSitesSeen || (stored.publishersAdded ? FIRST_PUBLISHER_SITES : []);
  const fresh = PUBLISHER_SITES.filter((h) => !seen.includes(h));
  if (!fresh.length) return;
  await chrome.storage.local.set({ publisherSitesSeen: PUBLISHER_SITES });
  if (stored.sites) await setShared({ sites: [...stored.sites, ...fresh.filter((h) => !stored.sites.includes(h))] }); // (shared: history 145)
}

chrome.runtime.onInstalled.addListener(() => addPublisherSites().then(syncScripts));
chrome.runtime.onStartup.addListener(syncScripts);
chrome.permissions.onAdded.addListener(syncScripts);
chrome.permissions.onRemoved.addListener(syncScripts);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.sites) syncScripts();
});

// The same on/off switch is also in the toolbar icon's right-click menu; the badge shows "off" while it is off.
const MENU_ID = "capture";

async function applyCaptureState() {
  const on = await isCaptureEnabled();
  chrome.action.setBadgeText({ text: on ? "" : "off" });
  chrome.action.setBadgeBackgroundColor({ color: "#777777" });
  chrome.contextMenus.update(MENU_ID, { checked: on }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(async () => {
  await setLanguageFromStorage();
  await chrome.contextMenus.removeAll(); // avoids a duplicate-id error when the extension is reloaded
  chrome.contextMenus.create({ id: MENU_ID, title: tr("menu.handle"), type: "checkbox", contexts: ["action"], checked: await isCaptureEnabled() });
  applyCaptureState();
});
chrome.runtime.onStartup.addListener(async () => {
  await setLanguageFromStorage();
  chrome.contextMenus.update(MENU_ID, { title: tr("menu.handle") }).catch(() => {});
  applyCaptureState();
});
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === MENU_ID) chrome.storage.local.set({ captureEnabled: info.checked });
});
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;
  if (changes.captureEnabled) applyCaptureState();
  if (changes.language) {
    await setLanguageFromStorage();
    chrome.contextMenus.update(MENU_ID, { title: tr("menu.handle") }).catch(() => {});
  }
});

// ---- A notification when a new announcement of Today's arXiv is out (off until the user switches it on in Settings) ----
// Every NOTIFY_PERIOD_MIN minutes an alarm wakes this worker (it asks nothing by itself); arXiv's feed is asked **once** for an
// announcement (author, 2026-12-03: "once, when Papurr is running after the feed's update time; not at the same moment"),
// NOTIFY_DELAY_MS after the announcement: arXiv announces at 20:00 US Eastern time and renews the feed at midnight, about four
// hours later, so the delay leaves an hour more. If Chrome was closed then, the one request is made when it starts. If the feed
// does not show the announcement yet, or fails, there is no second request (a holiday has no announcement). It only counts the papers:
// no AI is involved and nothing else is fetched. `todayNotifyState` = { seen: date of the last announcement notified (or
// skipped at switching on), expected, tries } stays on this computer; it is removed only when the user switches off.
// `todayNotifyLast` = { at, result } of the last time the feed was due, shown in Settings.
const NOTIFY_ALARM = "today-notify";
const NOTIFY_PERIOD_MIN = 30;
const NOTIFY_MAX_TRIES = 1;
const NOTIFY_DELAY_MS = 5 * 60 * 60 * 1000;
const NOTIFY_ID_PREFIX = "today-";

async function syncNotifyAlarm() {
  const { todayNotify, todayNotifyState } = await chrome.storage.local.get(["todayNotify", "todayNotifyState"]);
  const alarm = await chrome.alarms.get(NOTIFY_ALARM);
  if (todayNotify && !alarm) {
    // Switched on just now: what was announced before is not news. (Chrome may also drop the alarm at a restart or an
    // update: what was seen is then kept, so that an announcement made while Chrome was closed is still told.)
    if (!todayNotifyState) await chrome.storage.local.set({ todayNotifyState: { seen: lastAnnouncedDate(Date.now() - NOTIFY_DELAY_MS), expected: "", tries: 0 } });
    chrome.alarms.create(NOTIFY_ALARM, { periodInMinutes: NOTIFY_PERIOD_MIN, delayInMinutes: 1 });
  } else if (!todayNotify && alarm) {
    await chrome.alarms.clear(NOTIFY_ALARM);
    await chrome.storage.local.remove(["todayNotifyState", "todayNotifyLast"]);
  }
}

// Check, and remember what came of it (for Settings and the diagnostic report).
async function checkTodayNotify(now = Date.now()) {
  const result = await lookForAnnouncement(now);
  if (result !== "off" && result !== "up-to-date") await chrome.storage.local.set({ todayNotifyLast: { at: new Date(now).toISOString(), result } });
  return result;
}

// Returns what it did, as a word (for the tests): "off", "no-permission", "no-categories", "up-to-date", "gave-up", "failed",
// "waiting" (the feed does not show the new announcement yet), "empty" (it has no new paper of these categories), "notified".
async function lookForAnnouncement(now) {
  const { todayNotify, todayNotifyState } = await chrome.storage.local.get(["todayNotify", "todayNotifyState"]);
  if (!todayNotify) return "off";
  if (!(await chrome.permissions.contains({ permissions: ["notifications"] }))) return "no-permission";
  const categories = await getArxivCategories();
  if (!categories.length) return "no-categories";
  const expected = lastAnnouncedDate(now - NOTIFY_DELAY_MS);
  const state = todayNotifyState || { seen: expected, expected: "", tries: 0 };
  if (state.seen >= expected) return "up-to-date";
  const tries = state.expected === expected ? state.tries : 0;
  if (tries >= NOTIFY_MAX_TRIES) return "gave-up";
  await chrome.storage.local.set({ todayNotifyState: { seen: state.seen, expected, tries: tries + 1 } }); // (counted before asking: a failing request is not repeated)
  let found;
  try {
    const text = await arxivFeedText(categories); // (throws when neither address gives a feed)
    found = countArxivAnnouncement(text);
  } catch (e) {
    return "failed";
  }
  if (!found.date || found.date <= state.seen) return "waiting";
  await chrome.storage.local.set({ todayNotifyState: { seen: found.date, expected, tries: 0 } });
  if (!found.count) return "empty";
  await setLanguageFromStorage();
  const names = categories.length > 5 ? categories.slice(0, 5).join(", ") + "..." : categories.join(", ");
  chrome.notifications.create(NOTIFY_ID_PREFIX + found.date, {
    type: "basic", iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
    title: tr("notify.title"), message: tr("notify.body", { n: found.count, cats: names }),
  });
  return "notified";
}

chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === NOTIFY_ALARM) checkTodayNotify(); });
// (chrome.notifications exists only once the user has allowed it, which happens when the switch is turned on: then this runs again)
let clickListening = false;
function listenForNotificationClicks() {
  if (clickListening || !chrome.notifications) return;
  clickListening = true;
  chrome.notifications.onClicked.addListener((id) => {
    if (!id.startsWith(NOTIFY_ID_PREFIX)) return;
    chrome.notifications.clear(id);
    openToday();
  });
}
listenForNotificationClicks();
chrome.permissions.onAdded.addListener(listenForNotificationClicks);
chrome.runtime.onInstalled.addListener(syncNotifyAlarm);

// Papurr.app's window (theme.js): its size and place are kept when it is moved or resized. Only the windows that announce
// themselves count (chrome.storage.session: gone when the browser quits, so an old number cannot match another window).
chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== "app-window" || !sender || !sender.tab) return;
  chrome.storage.session.get("appWindows").then(({ appWindows }) => {
    const ids = Array.isArray(appWindows) ? appWindows : [];
    if (!ids.includes(sender.tab.windowId)) chrome.storage.session.set({ appWindows: [...ids, sender.tab.windowId] });
  });
});
let boundsTimer = null;
chrome.windows.onBoundsChanged.addListener((win) => {
  clearTimeout(boundsTimer); // (a drag makes many changes: the last one, half a second after it, is kept)
  boundsTimer = setTimeout(async () => {
    const { appWindows } = await chrome.storage.session.get("appWindows");
    if (!Array.isArray(appWindows) || !appWindows.includes(win.id) || !win.width || win.state === "minimized" || win.state === "fullscreen") return;
    await chrome.storage.local.set({ appWindowBounds: { left: win.left, top: win.top, width: win.width, height: win.height } });
  }, 500);
});
chrome.windows.onRemoved.addListener(async (id) => {
  const { appWindows } = await chrome.storage.session.get("appWindows");
  if (Array.isArray(appWindows) && appWindows.includes(id)) await chrome.storage.session.set({ appWindows: appWindows.filter((x) => x !== id) });
});

chrome.runtime.onStartup.addListener(() => syncNotifyAlarm().then(() => checkTodayNotify())); // (an announcement made while Chrome was closed)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.todayNotify) syncNotifyAlarm().then(() => checkTodayNotify());
});
