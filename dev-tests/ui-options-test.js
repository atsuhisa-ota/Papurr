(async () => {
  try {
    await sleep(300);
    const $ = (id) => document.getElementById(id);
    check("the installed version is shown at the bottom (from the manifest)", $("app-version").textContent === tr("app.version", { version: "9.8.7" }), $("app-version").textContent);
    {
      const links = [...document.querySelectorAll(".page-toc a")];
      const sections = [...document.querySelectorAll("body > section")];
      check("a table of contents lists the sections, without the ? beside the headings, hidden ones left out", links.length === sections.length && links.every((a, i) => a.getAttribute("href") === "#" + sections[i].id && a.textContent && !a.textContent.includes("?") && a.hidden === sections[i].hidden) && links.some((a) => a.classList.contains("on")), links.map((a) => a.textContent + (a.hidden ? "(hidden)" : "")).join("|"));
    }
    check("on a Mac Settings offers Papurr.app; the button asks the helper with the extension's ID and shows where it was made", !$("app-section").hidden && (($("make-app").click(), await sleep(100), true)) && window.helperCalls.some((m) => m.action === "make_app" && m.extensionId === "abcdefghijklmnopabcdefghijklmnop") && $("app-status").textContent.length > 0, JSON.stringify((window.helperCalls || []).slice(-1)) + " " + $("app-status").textContent);
    window.helperReply = () => ({ ok: false, error: "no way" }); $("make-app").click(); await sleep(100); delete window.helperReply;
    check("when the helper cannot make it, the reason is shown", $("app-status").textContent.includes("no way"), $("app-status").textContent);
    check("the storage used by Papurr is shown by the days kept, with its share of the space", /MB|KB/.test($("storage-use").textContent) && /\d+%/.test($("storage-use").textContent) && !$("storage-use").classList.contains("problem"), $("storage-use").textContent);
    { // settings kept in the papers folder
      window.chosen = true;
      FakeDir.prototype.queryPermission = async () => "granted";
      await setShared({ todayDays: 10 }); await sleep(300);
      const file = () => JSON.parse(fakeDir.text("papurr-settings.json")).items;
      check("a shared setting changed here is written to papurr-settings.json with the time of the change", file().todayDays.v === 10 && typeof file().todayDays.at === "string", fakeDir.text("papurr-settings.json"));
      fakeDir.put("papurr-settings.json", JSON.stringify({ schema: 1, items: { todayDays: { v: 20, at: "2099-01-01T00:00:00Z" } } }));
      const r = await syncShared();
      check("a newer value in the file (another computer) is taken over", r.pulled.includes("todayDays") && (await chrome.storage.local.get("todayDays")).todayDays === 20, JSON.stringify(r));
      fakeDir.put("papurr-settings.json", "{broken");
      await setShared({ todayDays: 5 }); await sleep(300);
      check("a file that cannot be read is never overwritten", fakeDir.text("papurr-settings.json") === "{broken", fakeDir.text("papurr-settings.json"));
      fakeDir.put("papurr-settings.json", JSON.stringify({ schema: 1, items: {} }));
      window.chosen = false;
    }
    {
      const mode = new URLSearchParams(location.search).get("app");
      await sleep(300);
      const updates = window.windowUpdates || [], told = (window.sentMessages || []).some((m) => m.type === "app-window");
      if (mode === "1" && new URLSearchParams(location.search).has("far")) check("a remembered place that is off the screen now (another display) is not used", told && updates.length === 0, JSON.stringify(updates));
      else if (mode === "1") check("in Papurr.app's window (?app=1) the page announces itself and puts the window where it was", told && updates.length === 1 && updates[0][0] === 7 && updates[0][1].width === 500 && updates[0][1].left === 0, JSON.stringify(updates) + told);
      else check("in an ordinary window nothing is announced and no window is moved", !told && updates.length === 0, JSON.stringify(updates));
    }
    { // the AI results kept in the folder
      window.chosen = true;
      FakeDir.prototype.queryPermission = async () => "granted";
      const nowIso = new Date().toISOString();
      await chrome.storage.local.set({ aiReasons: { p1: { en: { text: "mine", at: nowIso, model: "" } } } });
      const r1 = await syncAiCache();
      const file = () => JSON.parse(fakeDir.text("papurr-ai-cache.json"));
      check("the AI results of this computer are written to papurr-ai-cache.json", r1.pushed && file().reasons.p1.en.text === "mine", JSON.stringify(r1));
      const newer = new Date(Date.now() + 1000).toISOString();
      fakeDir.put("papurr-ai-cache.json", JSON.stringify({ schema: 1, scores: { stamp: "", scores: {} }, reasons: { p1: { en: { text: "theirs", at: newer } }, p2: { en: { text: "other paper", at: nowIso } } }, translations: {} }));
      const r2 = await syncAiCache();
      const kept = (await chrome.storage.local.get("aiReasons")).aiReasons;
      check("what another computer made is taken over (the newer one of a paper wins)", r2.pulled && kept.p1.en.text === "theirs" && kept.p2.en.text === "other paper", JSON.stringify(kept));
      fakeDir.put("papurr-ai-cache.json", "{broken");
      await chrome.storage.local.set({ aiReasons: { p3: { en: { text: "x", at: nowIso } } } });
      const r3 = await syncAiCache();
      check("a file that cannot be read is never overwritten", r3.unreadable && fakeDir.text("papurr-ai-cache.json") === "{broken", JSON.stringify(r3));
      fakeDir.put("papurr-ai-cache.json", "{}"); window.chosen = false;
    }
    {
      const xml = "<feed><entry><id>http://arxiv.org/abs/hep-th/9901001v3</id><title>Dark &amp; light\n  matter &#233;</title><author><name>Ann Smith</name></author><author><name>Bo Chen</name></author><arxiv:doi xmlns:arxiv=\"http://arxiv.org/schemas/atom\">10.1/ABC</arxiv:doi></entry></feed>";
      const viaDom = parseArxivEntry(new DOMParser().parseFromString(xml, "application/xml").querySelector("entry")).meta;
      check("the text reader of arXiv's answer (for the background script, which has no DOMParser) gives what the DOM reader gives", JSON.stringify(parseArxivMetaText(xml)) === JSON.stringify(viaDom), JSON.stringify([parseArxivMetaText(xml), viaDom]));
    }
    {
      const say = (m) => (window.messageListeners || []).forEach((f) => f(m));
      say({ type: "quiet-status", id: "j1", on: true, text: "Downloading 2301.12345" }); await sleep(400);
      const line = () => (document.querySelector(".busy-label") || {}).textContent || "";
      check("work done quietly by the background script (a snatched PDF link) is shown in the status line", line().includes("Downloading 2301.12345"), line());
      say({ type: "quiet-status", id: "j1", on: false }); await sleep(100);
      check("and the line is cleared when it is over", !line().includes("Downloading"), line());
      window.PAPURR_WAITS = { ...(window.PAPURR_WAITS || {}), quietstale: 700 };
      say({ type: "quiet-status", id: "j2", on: true, text: "Downloading 2301.99999" }); await sleep(450);
      const there = line().includes("Downloading 2301.99999");
      await sleep(600);
      check("a job that goes quiet (the worker was stopped) does not leave the line saying it works", there && !line().includes("Downloading"), line());
    }
    const themeSel = $("theme");
    check("the colour theme is chosen in Settings: automatic, light, dark, five more and seven with a motif", [...themeSel.options].map((x) => x.value).join() === "auto,light,dark,lavender,rose,plum,midnight,gray,field,dungeon,sky,cave,crystal,pocket,cherry" && themeSel.value === "auto");
    themeSel.value = "plum"; themeSel.dispatchEvent(new Event("change"));
    check("choosing one applies it at once and remembers it", document.documentElement.getAttribute("data-theme") === "plum" && localStorage.getItem("theme") === "plum" && getComputedStyle(document.body).backgroundColor === "rgb(30, 20, 38)", getComputedStyle(document.body).backgroundColor);
    themeSel.value = "auto"; themeSel.dispatchEvent(new Event("change"));
    {
      const ui = $("ui-edition");
      const link = () => document.querySelector('.header-actions a[href="inspire.html"]');
      const shown = () => !!link() && getComputedStyle(link()).display !== "none";
      check("the interface is the new one by default: no INSPIRE link in the header", ui.value === "new" && document.documentElement.dataset.ui === "new" && !shown());
      ui.value = "legacy"; ui.dispatchEvent(new Event("change"));
      check("the legacy interface is remembered and has the header link", localStorage.getItem("uiEdition") === "legacy" && currentUi() === "legacy" && shown());
      ui.value = "new"; ui.dispatchEvent(new Event("change"));
      check("and back", document.documentElement.dataset.ui === "new" && !shown());
    }
    check("automatic removes the choice (the system decides)", !document.documentElement.hasAttribute("data-theme"));
    check("the header here has every page and the switch, Settings marked", ["library.html", "today.html", "options.html"].every((h) => document.querySelector("header a[href='" + h + "']")) && document.querySelector("header a.current").getAttribute("href") === "options.html" && !!$("capture-toggle"));
    const sites = () => [...document.querySelectorAll("#sites li span")].map((s) => s.textContent);
    const dbs = () => [...document.querySelectorAll("#sites-db li span")].map((s) => s.textContent);
    check("databases and journal sites are listed apart", dbs().length === 3 && ["arxiv.org", "inspirehep.net", "ui.adsabs.harvard.edu"].every((h) => dbs().some((s) => s.startsWith(h))) && sites().length === DEFAULT_SITES.length - 3 && sites().some((s) => s.startsWith("journals.aps.org")) && !sites().some((s) => s.startsWith("arxiv.org")), dbs().join("|") + " // " + sites().join("|"));
    check("folder status shows none", $("folder-status").textContent.includes("No folder"));
    // choose folder
    window.showDirectoryPicker = async () => fakeDir;
    $("choose").click(); await sleep(100);
    check("choosing a folder is remembered", $("folder-status").textContent.includes("Papers"));
    // add a database (with its link icon)
    $("new-db-site").value = "https://scholar.google.com/scholar?q=x"; $("new-name").value = "Scholar"; $("new-template").value = "https://scholar.google.com/scholar?q=arxiv:{id}";
    $("add-db").click(); await sleep(150);
    check("database added to the databases", dbs().some((s) => s.startsWith("scholar.google.com") && s.includes("link icon")) && !sites().some((s) => s.startsWith("scholar")), dbs().join("|"));
    check("permission was requested for that site", permRequests.join() === "https://scholar.google.com/*", permRequests.join());
    const links = (await chrome.storage.local.get("dbLinks")).dbLinks;
    check("link icon stored with template", links.some((l) => l.host === "scholar.google.com" && l.name === "Scholar" && l.label === "Sch" && l.template.includes("{id}")), JSON.stringify(links));
    check("default link icons kept", ["arxiv.org", "inspirehep.net", "ui.adsabs.harvard.edu"].every((h) => links.some((l) => l.host === h)));
    $("new-db-site").value = "base.example.org"; $("new-name").value = ""; $("new-template").value = ""; $("add-db").click(); await sleep(50);
    check("a database needs its name and link", $("db-status").textContent.includes("https://") && !dbs().some((s) => s.startsWith("base.example.org")), $("db-status").textContent);
    $("new-db-site").value = "example.org"; $("new-name").value = "Ex"; $("new-template").value = "http://example.org/{id}"; $("add-db").click(); await sleep(50);
    check("non-https / missing-{id} link rejected", $("db-status").textContent.includes("https://") && !dbs().some((s) => s.startsWith("example.org")));
    // journal sites
    $("new-site").value = "not a site"; $("add").click(); await sleep(50);
    check("invalid site rejected", $("site-status").textContent.includes("site name"));
    $("new-site").value = "https://journals.example.org/abs/1"; $("add").click(); await sleep(150);
    check("journal site added to the journal sites (no icon)", sites().some((s) => s === "journals.example.org") && !dbs().some((s) => s.startsWith("journals.example.org")), sites().join("|"));
    permDeny = true; $("new-site").value = "denied.org"; $("add").click(); await sleep(50); permDeny = false;
    check("denied permission adds nothing", !sites().some((s) => s.startsWith("denied.org")) && $("site-status").textContent.includes("denied.org"));
    // remove
    [...document.querySelectorAll("#sites-db li")].find((li) => li.textContent.startsWith("scholar")).querySelector("button").click(); await sleep(100);
    check("remove drops the database and its icon", !dbs().some((s) => s.startsWith("scholar")) && !(await chrome.storage.local.get("dbLinks")).dbLinks.some((l) => l.host === "scholar.google.com") && $("db-status").textContent.includes("scholar"));
    // restore defaults
    $("new-site").value = "foo.org"; $("add").click(); await sleep(100);
    $("new-db-site").value = "scholar.google.com"; $("new-name").value = "Scholar"; $("new-template").value = "https://scholar.google.com/scholar?q={id}"; $("add-db").click(); await sleep(150);
    $("reset").click(); await sleep(150);
    check("restoring the journal sites resets only them (the added database stays)", sites().length === DEFAULT_SITES.length - 3 && !sites().some((s) => s.startsWith("foo.org")) && !sites().some((s) => s.startsWith("journals.example.org")) && dbs().some((s) => s.startsWith("scholar")) && $("site-status").textContent !== "", dbs().join("|"));
    $("reset-db").click(); await sleep(150);
    check("restoring the databases resets only them, with the built-in icons", dbs().length === 3 && !dbs().some((s) => s.startsWith("scholar")) && sites().length === DEFAULT_SITES.length - 3 && (await chrome.storage.local.get("dbLinks")).dbLinks === undefined && $("db-status").textContent !== "", dbs().join("|"));
    // a site list taken over from another computer names a site this computer is not allowed to read yet: said, with a button to allow it
    {
      const realContains = chrome.permissions.contains;
      chrome.permissions.contains = async (q) => ((q.origins || []).includes("https://elsewhere.example/*") && !permRequests.includes("https://elsewhere.example/*") ? false : realContains(q));
      await setShared({ sites: [...(await getSites()), "elsewhere.example"] });
      await renderSites(); await sleep(50);
      const li = [...document.querySelectorAll("#sites li")].find((x) => x.textContent.startsWith("elsewhere.example"));
      const buttons = li ? [...li.querySelectorAll("button")].map((b) => b.textContent) : [];
      check("a site this computer is not allowed to read is marked, with Allow and Remove", !!li && li.textContent.includes("not allowed on this computer") && buttons.join() === "Allow,Remove", li && li.textContent + " / " + buttons.join());
      li.querySelector("button").click(); await sleep(100);
      const again = [...document.querySelectorAll("#sites li")].find((x) => x.textContent.startsWith("elsewhere.example"));
      check("Allow asks for that site, and the mark goes", permRequests.includes("https://elsewhere.example/*") && again && !again.textContent.includes("not allowed"), again && again.textContent);
      await Promise.all([renderSites(), renderSites()]);
      const all = await getSites(), links = await getDbLinks();
      check("two lists drawn at once are not doubled", document.querySelectorAll("#sites li").length === all.filter((h) => !isDatabase(h, links)).length && document.querySelectorAll("#sites-db li").length === all.filter((h) => isDatabase(h, links)).length);
      chrome.permissions.contains = realContains;
      await setShared({ sites: (await getSites()).filter((h) => h !== "elsewhere.example") }); await renderSites();
    }
    // open mode
    document.querySelector('input[value="external"]').checked = true; document.querySelector('input[value="external"]').dispatchEvent(new Event("change"));
    $("viewer").value = " evince "; $("viewer").dispatchEvent(new Event("change")); await sleep(50);
    const st = await chrome.storage.local.get(["openMode", "viewer"]);
    check("open mode and viewer saved (trimmed)", st.openMode === "external" && st.viewer === "evince", JSON.stringify(st));
    chrome.runtime.sendNativeMessage = async (h, m) => ({ ok: true });
    $("test-viewer").click(); await sleep(100);
    check("Test button reports success", $("open-status").textContent.startsWith("OK"), $("open-status").textContent);
    chrome.runtime.sendNativeMessage = async (h, m) => ({ ok: true, app: { name: "Skim", path: "/Applications/Skim.app" } });
    $("test-viewer").click(); await sleep(100);
    check("Test names the app that will open the PDFs", $("open-status").textContent.includes("Skim") && $("open-app").textContent.includes("Skim") && $("open-app").textContent.includes("/Applications/Skim.app"), $("open-status").textContent + " | " + $("open-app").textContent);
    chrome.runtime.sendNativeMessage = async () => { throw new Error("Specified native messaging host not found."); };
    $("test-viewer").click(); await sleep(100);
    check("Test button explains a missing helper", $("open-status").textContent.includes("not installed"), $("open-status").textContent);
    // ---- the helper: registered or not, and where to read how
    chrome.runtime.sendNativeMessage = async () => ({ ok: true });
    await loadOpenSettings();
    check("a registered helper is reported, with no setup steps", $("helper-status").textContent.includes("set up") && !$("helper-status").textContent.includes("not set up") && $("helper-setup").textContent === "", $("helper-status").textContent + "|" + $("helper-setup").textContent);
    chrome.runtime.sendNativeMessage = async () => { throw new Error("Specified native messaging host not found."); };
    await loadOpenSettings();
    const helpLink = $("helper-status").querySelector("a");
    check("without the helper: says what it is for and links to Help (the steps for this system stay below)", $("helper-status").textContent.includes("not set up yet") && $("helper-status").textContent.includes("AI features") && !!helpLink && helpLink.getAttribute("href") === "help.html#openwith" && $("helper-setup").textContent.includes("Install helper"), $("helper-status").textContent + "|" + $("helper-setup").textContent);
    // ---- the folder's full path and the app that opens the PDFs (both come from the helper)
    let calls = [];
    const byAction = (replies) => { calls = []; chrome.runtime.sendNativeMessage = async (h, m) => { calls.push(m); const r = replies[m.action]; if (r instanceof Error) throw r; return r; }; };
    byAction({ ping: { ok: true, app: { name: "Preview", path: "/System/Applications/Preview.app" } }, locate: { ok: true, path: "/Users/me/Dropbox/Papers" } });
    window.chosen = true; fakeDir.files.delete(".paper-folder-id");
    await refreshFolder();
    check("the full path of the folder is shown", $("folder-path").textContent === "/Users/me/Dropbox/Papers" && $("folder-status").textContent.includes("Papers"), $("folder-path").textContent);
    check("the helper finds it by the marker file", fakeDir.text(".paper-folder-id") && calls.find((c) => c.action === "locate").token === fakeDir.text(".paper-folder-id").trim());
    byAction({ locate: { ok: true, path: "/Users/me/Dropbox/Papers" } });
    await refreshFolder();
    check("with the marker already there, only the path is asked", calls.map((c) => c.action).join() === "locate", calls.map((c) => c.action).join());
    fakeDir.files.delete(".paper-folder-id");
    byAction({ ping: new Error("Specified native messaging host not found."), locate: new Error("x") });
    await refreshFolder();
    check("without the helper: a short note, and no marker file is put into the folder", $("folder-path").textContent.includes("helper") && !fakeDir.files.has(".paper-folder-id"), $("folder-path").textContent);
    byAction({ ping: { ok: true, app: { name: "Preview", path: "/System/Applications/Preview.app" } } });
    await chrome.storage.local.set({ openMode: "external", viewer: "" });
    await showOpenApp();
    check("external app with an empty box: the system's default app is named", $("open-app").textContent.includes("Preview") && $("open-app").textContent.includes("/System/Applications/Preview.app"), $("open-app").textContent);
    await chrome.storage.local.set({ openMode: "chrome" });
    await showOpenApp();
    check("Chrome tab: no app line", $("open-app").textContent === "");
    byAction({ ping: { ok: false, error: "PDF app not found: Skimm" } });
    await chrome.storage.local.set({ openMode: "external", viewer: "Skimm" });
    await showOpenApp();
    check("a wrong app name is explained right there", $("open-app").textContent.includes("Skimm"), $("open-app").textContent);

    // ---- Today's arXiv categories
    const chips = () => [...document.querySelectorAll("#arxiv-cats .tag")];
    const chosenCats = async () => (await chrome.storage.local.get("arxivCategories")).arxivCategories || [];
    check("category buttons are listed, none selected at first", chips().length >= 15 && chips().every((c) => !c.classList.contains("selected")) && chips().some((c) => c.textContent === "hep-th"), chips().length);
    chips().find((c) => c.textContent === "hep-th").click(); await sleep(80);
    chips().find((c) => c.textContent === "astro-ph.CO").click(); await sleep(80);
    check("clicking a category selects and saves it", JSON.stringify(await chosenCats()) === '["hep-th","astro-ph.CO"]' && chips().find((c) => c.textContent === "hep-th").classList.contains("selected"), JSON.stringify(await chosenCats()));
    chips().find((c) => c.textContent === "hep-th").click(); await sleep(80);
    check("clicking again removes it", JSON.stringify(await chosenCats()) === '["astro-ph.CO"]');
    $("new-cat").value = "not a category!"; $("add-cat").click(); await sleep(50);
    check("an invalid category is refused with a hint", $("cat-status").textContent.includes("hep-th") && (await chosenCats()).length === 1, $("cat-status").textContent);
    $("new-cat").value = " cs.LG "; $("add-cat").click(); await sleep(80);
    check("another category can be added, and shows up as a button", (await chosenCats()).includes("cs.LG") && chips().some((c) => c.textContent === "cs.LG" && c.classList.contains("selected")) && $("new-cat").value === "");
    press($("new-cat"), "q-bio.NC"); await sleep(80);
    check("Enter in the box adds the category too", (await chosenCats()).includes("q-bio.NC"));
    chips().find((c) => c.textContent === "q-bio.NC").click(); await sleep(80);
    check("a custom category disappears when it is unselected", !chips().some((c) => c.textContent === "q-bio.NC"));
    // the notification for a new announcement
    const keep = $("today-keep");
    check("how many announcement days to keep: 5 at first, or 10 or 20", keep.value === "5" && [...keep.options].map((x) => x.value).join() === "5,10,20", keep.value);
    await chrome.storage.local.set({ todayHistory: Array.from({ length: 12 }, (_, i) => ({ date: "2026-09-" + String(i + 1).padStart(2, "0"), categories: ["hep-th"] })) });
    keep.value = "10"; keep.dispatchEvent(new Event("change")); await sleep(80);
    check("the choice is remembered and older lists beyond it are removed", (await chrome.storage.local.get("todayDays")).todayDays === 10 && (await chrome.storage.local.get("todayHistory")).todayHistory.length === 10);
    const nt = $("today-notify"), notifyOn = async () => (await chrome.storage.local.get("todayNotify")).todayNotify;
    check("the notification switch is in the Today's arXiv section and is off at first; nothing was asked", !!nt && !nt.checked && !!nt.closest("section").querySelector("#arxiv-cats") && permAsked.length === 0 && !(await notifyOn()));
    permDeny = true; nt.click(); await sleep(80); permDeny = false;
    check("without the permission it stays off and says why", !nt.checked && !(await notifyOn()) && $("notify-status").textContent === tr("today.notify.denied"), $("notify-status").textContent);
    nt.click(); await sleep(80);
    check("switching it on asks for the permission to show notifications (from the click) and is remembered", nt.checked && permAsked.join() === "notifications,notifications" && (await notifyOn()) === true && $("notify-status").textContent === "", permAsked.join());
    nt.click(); await sleep(60);
    check("switching it off is remembered", !nt.checked && (await notifyOn()) === false);
    const made = []; chrome.notifications.create = async (id, o) => { made.push(o); }; chrome.runtime.getURL = (p) => p;
    nt.click(); await sleep(60);
    $("notify-test").click(); await sleep(80);
    check("while it is on, a test notification can be sent, and the page says what to check if nothing appears", !$("notify-extras").hidden && made.length === 1 && $("notify-status").textContent === tr("today.notify.sent.mac"), made.length + " " + $("notify-status").textContent);
    nt.click(); await sleep(60);
    check("switched off, the test button is gone", $("notify-extras").hidden);
    const shown = (id) => getComputedStyle($(id)).display !== "none" && !$(id).closest("[hidden]");
    check("before they are used, the report box, the developer buttons and the test button are really invisible", !shown("diag-out") && !shown("dev-line") && !shown("notify-test") === $("notify-extras").hidden && !shown("update-notice"), ["diag-out", "dev-line", "update-notice"].filter(shown).join());
    // ---- for developers
    const dm = $("dev-mode");
    check("For developers: off at first; no buttons", !$("dev-section").hidden && !dm.checked && $("dev-body").hidden);
    const helperCalls = [];
    chrome.runtime.sendNativeMessage = async (h, m) => { helperCalls.push(m); return m.action === "dev_info" ? { ok: true, folder: "/home/x/pa'purr" } : { ok: true }; };
    dm.click(); await sleep(150);
    check("switched on: only asks the helper where the folder is; the command to run by hand is shown, safely quoted", !$("dev-body").hidden && helperCalls.map((m) => m.action).join() === "dev_info" && $("dev-line").textContent === "cd '/home/x/pa'\\''purr' && claude", $("dev-line").textContent + " " + JSON.stringify(helperCalls));
    $("dev-session").value = "resume"; $("dev-session").dispatchEvent(new Event("change")); await sleep(50);
    check("continuing an earlier session changes the line; nothing is ever asked to be opened", $("dev-line").textContent === "cd '/home/x/pa'\\''purr' && claude --resume" && helperCalls.every((m) => m.action === "dev_info"), $("dev-line").textContent);
    dm.click(); await sleep(80);
    check("switched off: the buttons are gone", $("dev-body").hidden);
    // ---- updates
    const up = $("update-check");
    let asked = 0; const realFetch = window.fetch;
    window.fetch = async () => { asked++; return { ok: true, status: 200, text: async () => JSON.stringify({ version: "9.9.0" }) }; };
    check("update notice: off at first, nothing asked", !up.checked && asked === 0 && $("update-notice").hidden);
    up.click(); await sleep(150);
    check("switched on: asked once, the newer version is named with a way to Help", asked === 1 && !$("update-notice").hidden && $("update-notice").textContent.includes("9.9.0") && !!$("update-notice").querySelector('a[href="help.html#update"]'), asked + " " + $("update-notice").textContent);
    await checkForUpdate(); await checkForUpdate();
    check("not asked again the same day", asked === 1 && (await checkForUpdate()) === "9.9.0");
    check("versions are compared as numbers; the same or an older one says nothing", newerVersion("0.26.0", "0.25.9") && newerVersion("0.100.0", "0.99.0") && !newerVersion("0.25.0", "0.25.0") && !newerVersion("0.24.9", "0.25.0"));
    window.fetch = async () => { throw new Error("offline"); };
    check("a failed request is silent and keeps what was known", (await checkForUpdate(Date.now() + 25 * 3600 * 1000)) === "9.9.0");
    up.click(); await sleep(100);
    check("switched off: the notice goes", $("update-notice").hidden && (await checkForUpdate()) === "");
    window.fetch = realFetch;
    notifyLevel = "denied"; nt.click(); await sleep(80); notifyLevel = "granted";
    check("when the system does not let Chrome show notifications, it says so", nt.checked && $("notify-status").textContent === tr("today.notify.blocked"), $("notify-status").textContent);
  } catch (e) { results.push("EXCEPTION " + e.stack); }
  document.getElementById("test-out").textContent = results.join("\n");
})();
