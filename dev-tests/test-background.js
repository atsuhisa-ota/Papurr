// Run background.js (a service worker) in a sandbox with a fake `chrome` to check it starts and behaves.
const fs = require("fs"), vm = require("vm"), assert = require("assert");
const dir = require("path").join(__dirname, "..", "extension") + "/";
const listeners = {}; const calls = []; const store = {};
const ev = (name) => ({ addListener: (f) => ((listeners[name] = listeners[name] || []).push(f)) });
const sent = []; const broadcasts = []; const natives = []; const alarms = {}; const notes = []; let grantedPerms = new Set(); let feedAnswer = null; const fetched = [];
let sessionIds = []; let contexts = []; // the open pages of the extension
const granted = new Set(["https://arxiv.org/*", "https://inspirehep.net/*", "https://ui.adsabs.harvard.edu/*"]);
const chrome = {
  runtime: { sendMessage: async (m) => { sent.push(m); }, getPlatformInfo: async () => ({ os: "mac" }), sendNativeMessage: async (host, m) => { natives.push(m); return { ok: true }; }, onMessage: ev("msg"), onInstalled: ev("installed"), onStartup: ev("startup"), getURL: (p) => "chrome-extension://id/" + p, openOptionsPage() {}, getContexts: async () => contexts },
  tabs: { create: (o) => calls.push(["tabs.create", o.url]), update: async (id, o) => calls.push(["tabs.update", id, o.url || ""]) },
  windows: { update: async () => {}, onBoundsChanged: ev("bounds"), onRemoved: ev("winRemoved") },
  action: { onClicked: ev("actionClick"), setBadgeText: (o) => calls.push(["badge", o.text]), setBadgeBackgroundColor() {} },
  permissions: { onAdded: ev("pAdded"), onRemoved: ev("pRemoved"), contains: async ({ origins, permissions }) => origins ? granted.has(origins[0]) : permissions.every((p) => grantedPerms.has(p)) },
  alarms: { onAlarm: ev("alarm"), get: async (n) => alarms[n], create: (n, o) => { alarms[n] = { name: n, ...o }; }, clear: async (n) => { delete alarms[n]; } },
  notifications: { onClicked: ev("noteClick"), create: (id, o) => notes.push({ id, ...o }), clear: (id) => calls.push(["note.clear", id]) },
  scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {}, registerContentScripts: async (s) => calls.push(["register", s[0].matches.slice().sort().join(",")]) },
  storage: { session: { get: async () => ({ appWindows: sessionIds }), set: async (o) => { sessionIds = o.appWindows; } }, onChanged: ev("storageChanged"), local: { remove: async (k) => { for (const x of [].concat(k)) delete store[x]; }, get: async (k) => { const keys = Array.isArray(k) ? k : [k]; return Object.fromEntries(keys.map((x) => [x, store[x]])); }, set: async (o) => Object.assign(store, o) } },
  contextMenus: { removeAll: async () => {}, create: (o) => calls.push(["menu.create", o.id, o.checked]), update: async (id, o) => calls.push(["menu.update", id, o.checked]), onClicked: ev("menuClick") },
};
const ctx = vm.createContext({ crypto: require("crypto").webcrypto, chrome, console, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Date, Object, Array, Map, Set, JSON, Math, Error, RegExp, Intl, TextEncoder, AbortController, String, parseInt,
  Blob, Uint8Array, URL, URLSearchParams, BroadcastChannel: class { postMessage(m) { broadcasts.push(m); } close() {} },
  fetch: async (url, opts) => { fetched.push(url); if (typeof feedAnswer === "function") return feedAnswer(url, opts); if (feedAnswer instanceof Error) throw feedAnswer; return feedAnswer; },
  importScripts: (...names) => names.forEach((f) => vm.runInContext(fs.readFileSync(dir + f, "utf8"), ctx)) });
vm.runInContext(fs.readFileSync(dir + "background.js", "utf8"), ctx);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const res = []; const t = (n, c, x) => { res.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " -> " + x)); if (!c) process.exitCode = 1; };
  t("background starts (common.js imported without errors)", Object.keys(listeners).length > 5, Object.keys(listeners));
  listeners.msg[0]({ type: "open-paper", id: "2301.12345", version: "v2" });
  listeners.msg[0]({ type: "open-journal", doi: "10.1/x", pdf: "https://p.example/a.pdf?x=1&y=2" });
  await sleep(50); // (the page is opened after the quiet way has looked at the settings)
  t("open-paper opens helper tab with id and version", calls.some((c) => c[1] === "chrome-extension://id/open.html?id=2301.12345&v=v2"), JSON.stringify(calls));
  t("open-journal opens helper tab with encoded pdf address", calls.some((c) => c[1] === "chrome-extension://id/open.html?doi=10.1%2Fx&pdf=https%3A%2F%2Fp.example%2Fa.pdf%3Fx%3D1%26y%3D2"), JSON.stringify(calls));
  listeners.msg[0]({ type: "open-journal", doi: "10.1/x", pdf: "https://p.example/a.pdf" }, { tab: { id: 42 } });
  await sleep(50);
  t("open-journal passes the tab where the link was clicked (for a retry through that page)", calls.some((c) => c[1] === "chrome-extension://id/open.html?doi=10.1%2Fx&pdf=https%3A%2F%2Fp.example%2Fa.pdf&src=42"), JSON.stringify(calls.slice(-1)));
  // Papurr.app's window: bounds are kept only for a window that announced itself, after the moving has stopped
  listeners.bounds[0]({ id: 5, left: 10, top: 20, width: 900, height: 700 }); await sleep(700);
  t("the size of a window that is not Papurr.app's is not kept", store.appWindowBounds === undefined, JSON.stringify(store.appWindowBounds));
  listeners.msg[listeners.msg.length - 1]({ type: "app-window" }, { tab: { windowId: 5 } }); await sleep(20);
  listeners.bounds[0]({ id: 5, left: 1, top: 1, width: 800, height: 600 }); listeners.bounds[0]({ id: 5, left: 10, top: 20, width: 900, height: 700 }); await sleep(700);
  t("a window that announced itself is kept, once after the moving (the last change)", JSON.stringify(store.appWindowBounds) === JSON.stringify({ left: 10, top: 20, width: 900, height: 700 }), JSON.stringify(store.appWindowBounds));
  listeners.bounds[0]({ id: 5, left: 0, top: 0, width: 900, height: 700, state: "minimized" }); await sleep(700);
  t("a minimized window does not overwrite it", store.appWindowBounds.left === 10, JSON.stringify(store.appWindowBounds));
  await listeners.winRemoved[0](5);
  t("a closed window is forgotten", sessionIds.length === 0, JSON.stringify(sessionIds));
  // ---- a PDF link snatched: no tab of Papurr's own when it can be done quietly (external PDF app, folder usable) ----
  {
    const files = new Map();
    const handle = (name) => ({ kind: "file", name, getFile: async () => { const c = files.get(name); return { name, size: c.length, lastModified: 1, text: async () => c, slice: (a, b) => ({ text: async () => c.slice(a, b) }) }; },
      createWritable: async () => { let buf = ""; return { write: async (d) => { buf = typeof d === "string" ? d : await d.text(); }, close: async () => files.set(name, buf) }; } });
    const dir = { name: "papers", queryPermission: async () => perm, getFileHandle: async (name, o) => { if (!files.has(name)) { if (o && o.create) files.set(name, ""); else { const e = new Error("nf"); e.name = "NotFoundError"; throw e; } } return handle(name); },
      removeEntry: async (name) => { files.delete(name); }, entries: async function* () { for (const n of files.keys()) yield [n, handle(n)]; } };
    let perm = "granted";
    vm.runInContext("loadDir = async () => __dir", Object.assign(ctx, { __dir: dir }));
    const atom = (id) => ({ ok: true, status: 200, text: async () => "<feed><entry><id>http://arxiv.org/abs/" + id + "v2</id><title>Quiet paper</title><author><name>Ann Smith</name></author></entry></feed>" });
    const pdf = { ok: true, status: 200, blob: async () => new Blob(["%PDF-1.4 fake"]) };
    let pdfAnswer = pdf;
    feedAnswer = (url) => (url.includes("export.arxiv.org") ? atom("2301.12345") : pdfAnswer);
    const quiet = async (message, sender) => { store.arxivLastRequest = 0; calls.length = 0; sent.length = 0; natives.length = 0; listeners.msg[0](message, sender || { tab: { id: 9 } }); await sleep(300); };
    store.openMode = "external"; store.viewer = "";
    await quiet({ type: "open-paper", id: "2301.12345" });
    t("a snatched arXiv link with the external PDF app: no tab, the file is saved and the helper opens it", !calls.some((c) => c[0] === "tabs.create") && files.has("2301.12345v2.pdf") && natives.some((m) => m.action === "open" && m.file === "2301.12345v2.pdf"), JSON.stringify([calls, [...files.keys()], natives]));
    t("the index has the paper, with its title", JSON.parse(files.get("index.json")).papers["2301.12345"].title === "Quiet paper", String(files.get("index.json")).slice(0, 200));
    t("the toolbar icon shows the work and the open pages are told (and told when it is over)", calls.some((c) => c[0] === "badge" && c[1] === "\u2026") && sent.some((m) => m.type === "quiet-status" && m.on && m.text) && sent[sent.length - 1].on === false, JSON.stringify([calls.filter((c) => c[0] === "badge"), sent.length]));
    fetched.length = 0;
    await quiet({ type: "open-paper", id: "2301.12345" });
    t("a paper that is saved already is opened without fetching again", natives.some((m) => m.action === "open") && !fetched.some((u) => u.includes("/pdf/")), JSON.stringify(natives));
    // a link inside a Papurr page: asked first; "done here" (no tab), or "not done" and the page goes on by itself (no tab from here)
    const ask = async (message, sender) => { store.arxivLastRequest = 0; calls.length = 0; natives.length = 0; let answer = null; listeners.msg[0](message, sender || { tab: { id: 9 } }, (a) => (answer = a)); await sleep(300); return answer; };
    store.openMode = "external";
    let answer = await ask({ type: "open-link", query: "?id=2301.12345&local=1" });
    t("a link inside a Papurr page, external app: answered done, no tab, the saved file is opened", answer && answer.ok === true && !calls.some((c) => c[0] === "tabs.create") && natives.some((m) => m.action === "open" && m.file === "2301.12345v2.pdf"), JSON.stringify([answer, calls, natives]));
    store.openMode = "chrome";
    answer = await ask({ type: "open-link", query: "?id=2301.99999&local=1" });
    t("...in Chrome mode: answered not done, and no tab is made from here (the link opens it itself, where it was)", answer && answer.ok === false && !calls.some((c) => c[0] === "tabs.create") && natives.length === 0, JSON.stringify([answer, calls]));
    store.openMode = "external"; perm = "prompt";
    answer = await ask({ type: "open-link", query: "?id=2301.99999&local=1" });
    t("...a folder that needs a click: not done either", answer && answer.ok === false && !calls.some((c) => c[0] === "tabs.create"), JSON.stringify([answer, calls]));
    perm = "granted";
    // the same request twice at once is done once
    fetched.length = 0; files.delete("2301.12345v2.pdf"); store.arxivLastRequest = 0; calls.length = 0; natives.length = 0;
    const two = []; listeners.msg[0]({ type: "open-link", query: "?id=2301.12345" }, { tab: { id: 9 } }, (a) => two.push(a)); listeners.msg[0]({ type: "open-link", query: "?id=2301.12345" }, { tab: { id: 9 } }, (a) => two.push(a));
    await sleep(500);
    t("a second click on the same paper while it is being saved starts nothing again", natives.filter((m) => m.action === "open").length === 1 && fetched.filter((u) => u.includes("/pdf/")).length === 1, JSON.stringify([natives.length, fetched]));
    // "Add to library" from a list inside Papurr: saved in the background in any open mode, no tab; the page is told whether it was done
    {
      store.openMode = "chrome"; files.delete("2301.12345v2.pdf");
      store.arxivLastRequest = 0; calls.length = 0; natives.length = 0; broadcasts.length = 0;
      let reply = null;
      listeners.msg[0]({ type: "save-quiet", id: "2301.12345" }, { tab: { id: 9 } }, (a) => (reply = a));
      await sleep(300);
      t("save-quiet: saved with no tab, nothing opened, the page is told, the library only reads its list again", reply && reply.ok === true && !calls.some((c) => c[0] === "tabs.create") && files.has("2301.12345v2.pdf") && natives.length === 0 && broadcasts.some((b) => b.type === "added" && b.quiet === true), JSON.stringify([reply, calls, natives, broadcasts]));
      store.arxivLastRequest = 0; broadcasts.length = 0; files.delete("2301.12345v2.pdf");
      listeners.msg[0]({ type: "save-quiet", id: "2301.12345", show: true, title: "T", authors: ["A B"], n: 1 }, { tab: { id: 9 } }, (a) => (reply = a));
      await sleep(300);
      t("save-quiet with show (a dropped link): the library is told to show the paper", broadcasts.some((b) => b.type === "added" && b.quiet === false), JSON.stringify(broadcasts));
      perm = "prompt"; reply = null;
      listeners.msg[0]({ type: "save-quiet", id: "2301.12345" }, { tab: { id: 9 } }, (a) => (reply = a));
      await sleep(100);
      t("save-quiet: a folder that needs a click is answered not-done (the page opens the tab itself)", reply && reply.ok === false && !calls.some((c) => c[0] === "tabs.create"), JSON.stringify(reply));
      perm = "granted";
    }
    store.openMode = "chrome";
    await quiet({ type: "open-paper", id: "2301.99999" });
    t("when the PDF is to be shown in Chrome the page opens in a tab, as before", calls.some((c) => c[0] === "tabs.create" && c[1] === "chrome-extension://id/open.html?id=2301.99999") && natives.length === 0, JSON.stringify(calls));
    store.openMode = "external"; perm = "prompt";
    await quiet({ type: "open-paper", id: "2301.99999" });
    t("when the folder needs a click the page opens in a tab, as before", calls.some((c) => c[0] === "tabs.create") && natives.length === 0, JSON.stringify(calls));
    perm = "granted"; pdfAnswer = { ok: false, status: 404 };
    await quiet({ type: "open-paper", id: "2301.77777" });
    t("when something goes wrong the page opens in a tab, where the user sees it", calls.some((c) => c[0] === "tabs.create" && c[1].includes("2301.77777")) && natives.length === 0 && sent[sent.length - 1].on === false, JSON.stringify(calls));
    feedAnswer = null; fetched.length = 0;
  }
  listeners.actionClick[0]();
  await sleep(20);
  t("toolbar icon opens the library", calls.some((c) => c[1] === "chrome-extension://id/library.html"));
  // existing user with a customized site list gets the publishers once
  store.sites = ["arxiv.org", "example.org"];
  const FIRST5 = ["journals.aps.org", "link.springer.com", "iopscience.iop.org", "www.sciencedirect.com", "academic.oup.com"];
  for (const f of listeners.installed) await f({ reason: "update" });
  await sleep(50);
  t("publisher sites added once to a customized list", FIRST5.concat(["www.aanda.org", "www.nature.com", "www.science.org", "www.annualreviews.org", "onlinelibrary.wiley.com", "www.mdpi.com", "scipost.org"]).every((h) => store.sites.includes(h)) && store.sites.includes("example.org"), JSON.stringify(store.sites));
  store.sites = store.sites.filter((h) => h !== "journals.aps.org");
  for (const f of listeners.installed) await f({ reason: "update" });
  await sleep(50);
  t("...and not again (user removal is respected)", !store.sites.includes("journals.aps.org"));
  // a user who already had the first five publishers gets only the new ones
  store.sites = ["arxiv.org", ...FIRST5.filter((h) => h !== "academic.oup.com")]; // removed OUP on purpose
  delete store.publisherSitesSeen; store.publishersAdded = true;
  for (const f of listeners.installed) await f({ reason: "update" });
  await sleep(50);
  t("update from the first version adds only the newer publishers", store.sites.includes("www.nature.com") && !store.sites.includes("academic.oup.com"), JSON.stringify(store.sites));
  t("content script registered only where permission exists", calls.filter((c) => c[0] === "register").every((c) => !c[1].includes("example.org")) && calls.some((c) => c[0] === "register"), JSON.stringify(calls.filter((c) => c[0] === "register")));
  t("menu created checked", calls.some((c) => c[0] === "menu.create" && c[1] === "capture" && c[2] === true));
  // switch off
  calls.length = 0;
  for (const f of listeners.menuClick) f({ menuItemId: "capture", checked: false });
  await sleep(20);
  t("menu click stores the switch", store.captureEnabled === false);
  for (const f of listeners.storageChanged) f({ captureEnabled: { newValue: false } }, "local");
  await sleep(50);
  t("badge shows 'off'", calls.some((c) => c[0] === "badge" && c[1] === "off"), JSON.stringify(calls));
  for (const f of listeners.storageChanged) f({ sites: { newValue: [] } }, "local");
  // ---- the notification for a new announcement of Today's arXiv
  const feed = (date, items) => ({ ok: true, status: 200, text: async () => "<?xml version='1.0'?><rss><channel><title>x</title><pubDate>" + date + " 00:00:00 -0400</pubDate>" +
    items.map(([id, type]) => "<item><title>t</title><link>https://arxiv.org/abs/" + id + "</link><description>arXiv:" + id + "v1 Announce Type: " + type + " \nAbstract: a</description><arxiv:announce_type>" + type + "</arxiv:announce_type></item>").join("") + "</channel></rss>" });
  const FRI = "Fri, 16 Oct 2026", THU = "Thu, 15 Oct 2026";
  const now1 = Date.UTC(2026, 9, 16, 5, 30); // Friday 01:30 New York time: Friday's announcement (made Thursday 20:00) is out and the feed has had its update (midnight) and an hour more
  const check1 = async (now = now1) => { store.arxivLastRequest = 0; return checkTodayNotify(now); };
  const checkTodayNotify = (n) => vm.runInContext("checkTodayNotify", ctx)(n);
  store.arxivCategories = ["hep-th", "astro-ph.CO"];
  store.todayNotify = true;
  grantedPerms = new Set();
  t("notification: without the permission nothing is asked", (await check1()) === "no-permission" && fetched.length === 0, fetched.length);
  grantedPerms = new Set(["notifications"]);
  for (const f of listeners.storageChanged) f({ todayNotify: { newValue: true } }, "local");
  await sleep(100);
  t("switching it on sets a 30-minute alarm and remembers what was announced before (not news)", !!alarms["today-notify"] && alarms["today-notify"].periodInMinutes === 30 && !!(store.todayNotifyState && store.todayNotifyState.seen), JSON.stringify([alarms, store.todayNotifyState]));
  store.todayNotifyState = { seen: "2026-10-15", expected: "", tries: 0 };
  feedAnswer = feed(THU, [["2610.00001", "new"]]);
  t("the feed still shows the old announcement: it waits (and counts the try)", (await check1()) === "waiting" && store.todayNotifyState.tries === 1 && notes.length === 0, JSON.stringify(store.todayNotifyState));
  t("the feed is asked for the followed categories", fetched[0] === "https://rss.arxiv.org/rss/hep-th+astro-ph.CO" && fetched.length === 1, fetched.join());
  t("it is asked once for an announcement: a second check gives up without a request", (await check1()) === "gave-up" && fetched.length === 1, fetched.length);
  t("an hour after the announcement (before the feed's update) nothing is asked yet", (await check1(Date.UTC(2026, 9, 16, 1, 0))) === "up-to-date" && fetched.length === 1, fetched.length);
  store.todayNotifyState = { seen: "2026-10-15", expected: "", tries: 0 };
  feedAnswer = feed(FRI, [["2610.00001", "new"], ["2610.00002", "new"], ["2610.00003", "new"], ["2610.00003", "new"], ["2610.00004", "cross"], ["2610.00005", "replace"], ["2610.00006", "replace-cross"]]);
  t("a new announcement: one notification with the number of papers (new and cross-lists, each once; replacements not counted)", (await check1()) === "notified" && notes.length === 1 && notes[0].id === "today-2026-10-16" && notes[0].message.includes("4") && notes[0].message.includes("hep-th, astro-ph.CO"), JSON.stringify(notes));
  const fetchedBefore = fetched.length;
  t("afterwards nothing more is asked or shown for that announcement", (await check1()) === "up-to-date" && fetched.length === fetchedBefore && notes.length === 1);
  listeners.noteClick[0]("today-2026-10-16");
  await sleep(20);
  t("a click on the notification opens Today's arXiv and clears it", calls.some((c) => c[0] === "tabs.create" && c[1] === "chrome-extension://id/today.html") && calls.some((c) => c[0] === "note.clear"));
  const tabsBefore = calls.filter((c) => c[0] === "tabs.create").length;
  listeners.noteClick[0]("something-else");
  t("a notification that is not ours is left alone", calls.filter((c) => c[0] === "tabs.create").length === tabsBefore);
  {
    const page = (tabId, name) => ({ tabId, windowId: 1, documentUrl: "chrome-extension://id/" + name });
    const act = async (fn) => { const from = calls.length; fn(); await sleep(20); return calls.slice(from).filter((c) => c[0].startsWith("tabs.")).map((c) => c.join(" ")).join("|"); };
    contexts = [];
    let did = await act(() => listeners.actionClick[0]({ windowId: 1 }));
    t("the toolbar icon opens the library when no Papurr tab is open", did === "tabs.create chrome-extension://id/library.html", did);
    contexts = [page(3, "open.html?id=1"), page(7, "today.html")];
    did = await act(() => listeners.actionClick[0]({ windowId: 1 }));
    t("with a Papurr page open the icon goes there, as it was left (an opening tab does not count)", did === "tabs.update 7 ", did);
    contexts = [page(9, "library.html")];
    did = await act(() => listeners.noteClick[0]("today-2026-10-09"));
    t("the notification shows Today's arXiv in Papurr's tab", did === "tabs.update 9 chrome-extension://id/today.html", did);
    contexts = [page(9, "library.html"), page(7, "today.html")];
    did = await act(() => listeners.noteClick[0]("today-2026-10-09"));
    t("or in the tab that shows it already", did === "tabs.update 7 ", did);
    contexts = [];
  }
  // next announcement (Monday's): a feed without any new paper of these categories moves on silently
  const now2 = Date.UTC(2026, 9, 19, 5, 30);
  feedAnswer = feed("Mon, 19 Oct 2026", [["2610.00007", "replace"]]);
  t("an announcement without a new paper of these categories gives no notification (and is not asked again)", (await check1(now2)) === "empty" && notes.length === 1 && (await check1(now2)) === "up-to-date", JSON.stringify(store.todayNotifyState));
  // Chrome was restarted and dropped the alarm: what was seen is kept, so the announcement made meanwhile is still told
  const seenBefore = JSON.stringify(store.todayNotifyState);
  delete alarms["today-notify"];
  await vm.runInContext("syncNotifyAlarm", ctx)();
  t("a lost alarm is set again without calling the latest announcement already seen", !!alarms["today-notify"] && JSON.stringify(store.todayNotifyState) === seenBefore, JSON.stringify(store.todayNotifyState));
  t("what came of the last check is remembered for Settings", store.todayNotifyLast && store.todayNotifyLast.result === "empty", JSON.stringify(store.todayNotifyLast));
  // a holiday: the feed never shows the new date; it is asked once
  const now3 = Date.UTC(2026, 9, 20, 5, 30);
  feedAnswer = feed("Mon, 19 Oct 2026", [["2610.00007", "new"]]);
  fetched.length = 0; const results1 = [];
  for (let i = 0; i < 4; i++) results1.push(await check1(now3));
  t("when the announcement never shows up (a holiday) the feed is asked once, then it gives up", results1[0] === "waiting" && results1.slice(1).every((r) => r === "gave-up") && fetched.length === 1, results1.join());
  // a failing request is not tried again either
  const now4 = Date.UTC(2026, 9, 21, 5, 30);
  feedAnswer = new Error("offline");
  t("a failed request is not an error and not a notification", (await check1(now4)) === "failed" && notes.length === 1);
  t("and it is not asked again for that announcement", (await check1(now4)) === "gave-up");
  const now5 = Date.UTC(2026, 9, 22, 5, 30);
  feedAnswer = { ok: true, status: 200, text: async () => "<html>maintenance</html>" };
  fetched.length = 0;
  t("an answer that is not a feed is not read as 'no papers'", (await check1(now5)) === "failed" && notes.length === 1);
  t("when rss.arxiv.org gives no feed, export.arxiv.org is asked once, and nothing more", fetched.length === 2 && fetched[0].startsWith("https://rss.arxiv.org/rss/") && fetched[1].startsWith("https://export.arxiv.org/rss/"), fetched.join());
  const now5b = Date.UTC(2026, 9, 22, 6, 0);
  store.todayNotifyState = { seen: "2026-10-15", expected: "", tries: 0 };
  feedAnswer = (url) => (url.startsWith("https://rss.arxiv.org/") ? { ok: false, status: 403, clone: () => ({ text: async () => "Rate exceeded." }), text: async () => "Rate exceeded." } : feed("Thu, 22 Oct 2026", [["2610.00009", "new"]]));
  fetched.length = 0;
  t("rss.arxiv.org limited (Rate exceeded): the same feed from export.arxiv.org is used", (await check1(now5b)) === "notified" && fetched.length === 2 && notes.length === 2, fetched.join() + " " + notes.length);
  const now6 = Date.UTC(2026, 9, 23, 5, 30);
  feedAnswer = feed("Fri, 23 Oct 2026", [["2610.00008", "new"]]);
  t("the next announcement is asked once more, and told", (await check1(now6)) === "notified" && notes.length === 3);
  // no categories, switched off
  store.arxivCategories = [];
  store.todayNotifyState = { seen: "2026-10-01", expected: "", tries: 0 };
  t("without followed categories there is nothing to ask", (await check1(now4)) === "no-categories");
  store.arxivCategories = ["hep-th"]; store.todayNotify = false;
  t("switched off: nothing is asked", (await check1(now4)) === "off");
  for (const f of listeners.storageChanged) f({ todayNotify: { newValue: false } }, "local");
  await sleep(100);
  t("switching it off removes the alarm and what it remembered", !alarms["today-notify"] && !store.todayNotifyState, JSON.stringify([alarms, store.todayNotifyState]));
  fetched.length = 0; listeners.alarm[0]({ name: "other" }); await sleep(30);
  t("an alarm of another name does nothing", fetched.length === 0);
  t("the alarm handler never touches the AI", !/aiRun|ai\.js/.test(fs.readFileSync(dir + "background.js", "utf8")));
  console.log(res.join("\n"));
})();
