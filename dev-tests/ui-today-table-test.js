// Today's arXiv, the new interface (history 117): rows, the window with its operations, the calendar, followed authors,
// and, with AI on (?ai, set up here with fakes), relevance, ratings and the translation switch. ?ja: Japanese texts.
(async () => {
  try {
    const q = new URLSearchParams(location.search);
    const $ = (id) => document.getElementById(id);
    const rows = () => [...document.querySelectorAll("#list .row.paper")];
    const titles = () => rows().map((r) => r.querySelector(".title").textContent);
    const rowOf = (word) => rows().find((r) => r.textContent.includes(word));
    const head = () => $("phead").textContent;
    const op = (cls) => $("acts").querySelector("." + cls);
    const key = (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    const made = [];
    chrome.tabs.create = async (o) => made.push(o.url);
    const done = () => { document.getElementById("test-out").textContent = results.join("\n"); };
    if (q.has("returning")) { // (back from the Library: the day that was open is there at once; nothing is asked of arXiv by itself)
      await sleep(250);
      check("the day that was open is shown at once, and arXiv has not been asked", titles().join("|") === "Kept from Oct 6" && $("bar").querySelector(".date").textContent.includes("6") && requests.length === 0, titles().join("|") + " " + requests.length);
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      delete document.visibilityState;
      check("and leaving the page remembers it", JSON.parse(localStorage.getItem("todayPlace")).day === "2026-10-06", localStorage.getItem("todayPlace"));
      $("today-refresh").click(); await sleep(1500);
      check("the button asks for today's list and shows it when it arrives (the click was a request for it)", rows().length === 2 && $("bar").querySelector(".date").textContent.includes("8") && !document.querySelector("#list .loading"), titles().join("|"));
      return done();
    }
    if (q.has("fullstorage")) { // (above 90% of the browser's storage the page says so, with the way to Settings)
      await sleep(600);
      check("a nearly full storage is announced on the page, with a link to Settings", !$("storage-warning").hidden && /9[0-9]%/.test($("storage-warning").textContent) && !!$("storage-warning").querySelector("a[href='options.html']"), $("storage-warning").textContent);
      return done();
    }
    if (q.has("manual")) { // (nothing kept: opening the page asks nothing; the button at the top left asks)
      await sleep(400);
      check("with nothing kept the page asks nothing and says how to get the list", requests.length === 0 && !!document.querySelector("#list .not-fetched") && $("pane").hidden && !!$("today-refresh") && !$("today-refresh").hidden, requests.length + " " + $("list").textContent);
      check("the button is the first thing in the left column", $("side").firstElementChild.contains($("today-refresh")), $("side").firstElementChild.className);
      $("today-refresh").click(); await sleep(1200);
      check("a click asks arXiv and shows the list", requests.length > 0 && rows().length === 2 && !document.querySelector("#list .not-fetched"), requests.length + " " + rows().length);
      return done();
    }
    if (q.has("nofeed")) { // (the feed answers but lists nothing: the day's announcement is asked from the API by its window)
      await sleep(4500); // (the 3 s pause between requests)
      check("an empty feed: the day is asked from the API by its submission window and shown, marked approximate, under the feed's date", requests.length === 2 && requests[0].includes("/rss/") && requests[1].includes("submittedDate") && rows().length > 0 && !!$("bar").querySelector(".approx") && !document.querySelector("#list .load-failed"), requests.length + " " + rows().length + " " + $("bar").textContent);
      return done();
    }
    if (q.has("estcache")) { // (an estimated list kept by an earlier version is not shown as a day's list)
      await sleep(400);
      check("a kept estimated list is not shown; the page says nothing is fetched yet", rows().length === 0 && !!document.querySelector("#list .not-fetched") && requests.length === 0, rows().length + " " + requests.length);
      return done();
    }
    if (q.has("repeat")) { // (the same list under a later date is the earlier day's: not a second day)
      await sleep(900);
      const days = (await chrome.storage.local.get("todayHistory")).todayHistory.map((h) => h.date);
      check("a list that arrives again under a later date is shown under its own (earlier) date, and no second day is kept", $("bar").querySelector(".date").textContent.includes("7") && days.join() === "2026-10-07", $("bar").textContent + " " + days.join());
      check("the page says the list is behind the clock instead", $("msg").textContent.length > 0, $("msg").textContent);
      return done();
    }
    if (q.has("oldcache")) { // (a kept list from 3 days ago, arXiv answers slowly: what is kept is there at once; the click asks)
      await sleep(250);
      check("a kept list is shown at once without asking: no loading screen, the left column and the calendar are there", rows().length === 1 && titles()[0].includes("From the kept list") && requests.length === 0 && !document.querySelector("#list .loading") && document.querySelectorAll("#sidebody .side-item").length > 0 && !$("calendar").hidden && $("today-updated").textContent.length > 0, rows().length + " " + requests.length + " " + $("today-updated").textContent);
      $("today-refresh").click(); await sleep(300);
      check("while arXiv is asked the kept list stays", rows().length === 1 && titles()[0].includes("From the kept list") && requests.length === 1, titles().join("|") + " " + requests.length);
      await sleep(1500);
      check("when today's list arrives it replaces the kept one", rows().length === 2 && !titles().join("|").includes("From the kept list") && $("bar").querySelector(".date").textContent.includes("8"), titles().join("|"));
      return done();
    }
    await sleep(1200);

    if (q.has("refused") && q.has("history")) { // (a day chosen in the calendar cannot be got: an empty list under that date, with the reason)
      await sleep(3900); // (the feed is asked at its second address after arXiv's pause)
      document.querySelector('#calendar .day[data-date="2026-10-05"]').click(); await sleep(4500); // (the 3 s pause between requests)
      check("a day that cannot be got shows an empty list under the chosen date, with the reason, not the list shown before", rows().length === 0 && $("bar").querySelector(".date").textContent.includes("5") && $("list").textContent.includes("403") && $("pane").hidden && document.querySelector('#calendar .day.on').dataset.date === "2026-10-05", $("bar").textContent + " | " + $("list").textContent);
      check("the same day can be tried again, and the kept days are still there", !!document.querySelector("#list .load-failed button.retry") && !!document.querySelector('#calendar .day[data-date="2026-10-07"]:not(.unread)'));
      return done();
    }
    if (q.has("refused")) { // (arXiv refuses everything, and nothing is kept: one request only, the reason in words, a way to try again)
      await sleep(4500);
      check("a refusal (403) is asked once at each feed address (rss.arxiv.org, then export.arxiv.org), not again through the API, and said in words", requests.length === 2 && requests[0].startsWith("https://rss.arxiv.org/rss/") && requests[1].startsWith("https://export.arxiv.org/rss/") && $("list").textContent.includes("403") && !!$("msg").querySelector("button.check-connection"), requests.length + " " + $("list").textContent);
      check("with nothing to show the list's place says so with a Try again button, not \"no papers\"", !!document.querySelector("#list .load-failed button.retry") && !document.querySelector(".empty-list") && $("pane").hidden, $("list").textContent);
      document.querySelector("#list .load-failed button.retry").click(); await sleep(500);
      check("trying again at once is not sent: arXiv has just refused (a minute's pause)", requests.length === 2 && $("msg").textContent.length > 0, requests.length + " " + $("msg").textContent);
      return done();
    }
    if (q.has("stale")) { // (the last list is 3 days old and arXiv refuses: an empty list under today's date and the reason; the kept list is one click away)
      await sleep(3800);
      check("when arXiv fails the list's place is empty and says which day could not be got, why, and offers the kept list and the connection check", rows().length === 0 && $("list").textContent.includes("503") && $("bar").querySelector(".date").textContent.includes("8") && !!$("msg").querySelector("button.check-connection") && !!document.querySelector("#list .show-kept"), rows().length + " " + $("list").textContent);
      document.querySelector("#list .show-kept").click(); await sleep(300);
      check("the kept list shows under ITS own date (Oct 7) and says when it was fetched", rows().length === 1 && titles()[0].includes("From the kept list") && $("bar").querySelector(".date").textContent.includes("7") && !$("bar").querySelector(".date").textContent.includes("8") && $("today-updated").textContent.length > 0, $("bar").textContent);
      return done();
    }
    if (q.has("feedbad")) { // (the feed is a web page: the announcement already made is asked from the API by its window, under its own date)
      await sleep(7500); // (both feed addresses, then the API, each after arXiv's pause)
      check("a feed that is not a feed (at either address): the latest announcement is asked from the API by submission time, under its own date, marked as an estimate", requests.length === 3 && requests[2].includes("submittedDate") && rows().length === 2 && $("bar").querySelector(".date").textContent.includes("8") && !!$("bar").querySelector(".approx"), requests.length + " " + rows().length + " " + $("bar").textContent);
      return done();
    }
    if (q.has("behind")) { // (the kept list has Oct 7's date, the clock says Oct 8's announcement is out)
      await sleep(1500);
      check("a list that is behind the clock is said so; nothing is asked of arXiv by itself", rows().length === 1 && requests.length === 0 && $("msg").textContent.length > 0, requests.length + " " + $("msg").textContent);
      $("today-refresh").click(); await sleep(1500);
      check("the button asks arXiv, the list is the new one and the note is gone", requests.some((r) => r.includes("/rss/")) && rows().length === 2 && $("msg").textContent === "" && $("bar").querySelector(".date").textContent.includes("8"), requests.length + " " + rows().length + " " + $("msg").textContent);
      return done();
    }
    if (q.has("cached")) { // (a list made just now; two quick clicks on Refresh are one request)
      await sleep(500);
      check("a list made a moment ago is shown at once, without asking arXiv", requests.length === 0 && rows().length === 1, requests.length + " " + rows().length);
      $("today-refresh").click(); $("today-refresh").click(); await sleep(1500);
      check("two quick clicks on Refresh make one request", requests.filter((r) => r.includes("/rss/")).length === 1 && rows().length === 2, requests.join("|") + " " + rows().length);
      return done();
    }

    check("one row a paper: mark, title, authors by family name, number", rows().length === 2 && rowOf("Newest on strings").querySelector(".authors").textContent === "Smith, Chen" && rowOf("Newest on strings").querySelector(".number").textContent === "2610.00003", titles().join("|"));
    check("new submissions and cross-lists are headed; cross-lists start folded", document.querySelector(".section-new").textContent.includes("(2)") && document.querySelector(".section-cross").textContent.includes("(1)") && !rowOf("Dark energy"), document.querySelector("#list").textContent.slice(0, 200));
    document.querySelector(".section-cross").click(); await sleep(50);
    check("a click on the heading opens them", !!rowOf("Dark energy") && rows().length === 3, titles().join("|"));
    check("every other row is a shade apart", !rows()[0].classList.contains("odd") && rows()[1].classList.contains("odd") && getComputedStyle(rows()[1]).backgroundColor !== getComputedStyle(rows()[2]).backgroundColor, rows().map((r) => r.className).join("|"));
    check("the date is shown large, with the number of papers", $("bar").querySelector(".date").textContent.includes("8") && $("bar").querySelector(".sum").textContent.includes("3"), $("bar").textContent);
    check("a paper is always shown in the window: title, all authors, abstract", !$("pane").hidden && head().includes("Newest on strings") && head().includes("Ann Smith") && $("pbody").textContent.includes("We study strings"), head());
    check("a saved paper is ticked after its title; a note-only one is not", rowOf("Dark energy").querySelector(".title").nextElementSibling === rowOf("Dark energy").querySelector(".saved-mark") && !rowOf("Newest on strings").querySelector(".saved-mark"));
    check("operations of an unsaved paper: add and open, open in library, make a note; no AI ones while AI is off", op("add").textContent.includes("Add to library and open") && op("add").getAttribute("href").startsWith("open.html?id=2610.00003&v=v1&title=") && !op("add").getAttribute("href").includes("save=1") && op("add").target === "_blank" && !op("pdf") && op("note").getAttribute("href") === "note.html?id=2610.00003" && !op("translate") && !$("rate").textContent, $("acts").innerHTML);
    rowOf("lattice").click(); await sleep(50);
    check("a click on a row shows that paper; making a note of an unsaved one asks the note page for a new note", head().includes("Yesterday's lattice") && rowOf("lattice").classList.contains("cur") && op("openlib").disabled && !op("openlib").getAttribute("href") && op("note").getAttribute("href") === "note.html?id=2610.00001&new=1", op("note").getAttribute("href"));
    rowOf("Dark energy").click(); await sleep(50);
    check("a saved paper: Open PDF, and open in library goes to it in this tab", !op("add") && op("pdf").textContent.includes("Open PDF") && op("pdf").getAttribute("href") === "open.html?id=2610.00002&local=1" && op("openlib").getAttribute("href") === "library.html?highlight=2610.00002" && !op("openlib").target, $("acts").innerHTML);
    const laterName = /Read later|後で読む/;
    const tagsOf = (id) => (JSON.parse(fakeDir.text("index.json")).papers[id] || {}).tags;
    check("Read later is offered for a saved paper, greyed for one that is not in the library", !!op("later") && !op("later").disabled && laterName.test(op("later").textContent), $("acts").textContent);
    op("later").click(); await sleep(150);
    check("it tags the paper in the library (an ordinary tag), the row gets a mark and the button turns into the way back", laterName.test((tagsOf("2610.00002") || [])[0] || "") && !!rowOf("Dark energy").querySelector(".later-mark") && op("later").classList.contains("on"), JSON.stringify(tagsOf("2610.00002")));
    check("the Reading list in the left column counts it", document.querySelector("#sidebody .later-open .n").textContent === "1", document.querySelector("#sidebody .later-open").textContent);
    document.querySelector("#sidebody .later-open").click(); await sleep(150);
    check("opening the list shows the library's tagged papers in the table, flat, with the abstract seen on this page", rows().length === 1 && titles()[0].includes("Dark energy") && !document.querySelector("#list .section") && $("bar").querySelector(".date").textContent.match(laterName) && $("pbody").textContent.includes("A very long abstract"), titles().join("|") + " " + $("bar").textContent);
    op("later").click(); await sleep(150);
    check("taking it off removes the tag, and the row stays until the list is opened again", !tagsOf("2610.00002") && rows().length === 1 && !op("later").classList.contains("on"), JSON.stringify(tagsOf("2610.00002")));
    key("l"); await sleep(150);
    check("the key L does the same", !!tagsOf("2610.00002") && op("later").classList.contains("on"), JSON.stringify(tagsOf("2610.00002")));
    document.querySelector("#sidebody .later-open").click(); await sleep(400);
    check("the same item leads back to today's list", rows().length === 3 && !document.querySelector("#sidebody .later-open.on") && $("bar").querySelector(".date").textContent.includes("8"), rows().length + " " + $("bar").textContent);
    rowOf("lattice").click(); await sleep(50);
    check("a paper that is not in the library cannot be put on the list", op("later").disabled, "");
    rowOf("Dark energy").click(); await sleep(50);
    key("ArrowUp"); await sleep(50);
    check("arrow keys move through the papers", head().includes("Yesterday's lattice"), head());
    const opened = [];
    const stop = (e) => { const a = e.target.closest && e.target.closest("a.op"); if (a) { e.preventDefault(); opened.push(a.getAttribute("href")); } };
    document.addEventListener("click", stop, true);
    key("s"); await sleep(100);
    document.removeEventListener("click", stop, true);
    check("S adds the paper and opens it (in a tab of its own)", opened.length === 1 && opened[0].startsWith("open.html?id=2610.00001") && op("add").textContent.includes("Adding"), opened.join() + " " + $("acts").textContent);
    adding.clear();

    // ---- the calendar
    const day = (d) => document.querySelector('#calendar [data-date="' + d + '"]');
    check("the calendar offers the kept announcement days, Monday to Friday", !!day("2026-10-08") && day("2026-10-08").classList.contains("on") && day("2026-10-02").tagName === "BUTTON" && day("2026-10-01").tagName === "SPAN" && !day("2026-10-04"), $("calendar").textContent);
    check("a day not fetched yet is marked so", day("2026-10-05").classList.contains("unread") && !day("2026-10-08").classList.contains("unread"));
    day("2026-10-05").click(); await sleep(5000); // (arXiv requests are 3 s apart)
    check("a click fetches it once, and it counts as fetched", day("2026-10-05").classList.contains("on") && !day("2026-10-05").classList.contains("unread") && titles().some((t) => t.includes("Fetched")), titles().join("|") + " " + day("2026-10-05").className);
    key("ArrowRight"); await sleep(9000);
    check("the left and right keys go from day to day", [...document.querySelectorAll("#calendar .day.on")].length === 1 && !day("2026-10-05").classList.contains("on"));
    day("2026-10-08").click(); await sleep(9000);
    check("the latest day is the latest list again", titles().includes("Newest on strings"), titles().join("|"));
    check("arXiv's holidays are known", ARXIV_HOLIDAYS.has("2026-11-26") && !ARXIV_HOLIDAYS.has("2026-11-27"));

    // ---- categories
    const cat = (name) => [...document.querySelectorAll("#sidebody .category")].find((b) => b.querySelector(".name").textContent === name);
    cat("astro-ph.CO").click(); await sleep(50);
    check("a category shows only its papers", titles().join() === "Dark energy sums", titles().join("|"));
    cat("All").click(); await sleep(50);

    // ---- following
    check("nobody is followed at first", document.querySelector(".follow-open .n").textContent === "0" && !document.querySelector(".section-follow"));
    rowOf("Newest on strings").click(); await sleep(50);
    $("phead").querySelector(".author").click(); await sleep(200);
    const file = () => JSON.parse(fakeDir.text("papurr-follows.json"));
    check("a click on an author follows: saved in the folder, shared", file().authors["smith|ann"] && file().authors["smith|ann"].on === true, fakeDir.text("papurr-follows.json"));
    check("following moves nothing while reading; the name is marked", !document.querySelector(".section-follow") && !!rowOf("Newest on strings").querySelector(".authors .followed"));
    document.querySelector(".order-newest").click(); await sleep(100);
    check("their papers come first when the list is arranged again, under their own heading", !!document.querySelector(".section-follow") && document.querySelector("#list .section").classList.contains("section-follow") && !!rows()[0].querySelector(".authors .followed") && $("phead").querySelector(".author.followed").textContent === "★Ann Smith");
    check("another spelling of the name is the same person", samePerson("A. Smith", "Ann Smith") && samePerson("Smith, Ann", "Ann Smith") && samePerson("Ann B. Smith", "Ann Smith") && samePerson("J.-W. Li", "Jian-Wei Li") && samePerson("Yu. Petrov", "Yuri Petrov") && samePerson("Jos\u00e9 P\u00e9rez", "Jose Perez") && samePerson("ATLAS Collaboration", "ATLAS Collaboration"));
    check("different full names with the same initial are different people", !samePerson("Alan Smith", "Ann Smith") && !samePerson("Wen Li", "Wei Li") && !samePerson("Wei-Ming Li", "Wei Li") && !samePerson("Bo Smith", "Ann Smith") && !samePerson("Ann Q. Smith", "Ann B. Smith") && authorKey("Alan Smith") !== authorKey("Ann Smith"));
    document.querySelector(".follow-open").click(); await sleep(100);
    const people = () => [...document.querySelectorAll("#people .person")];
    check("the list opens as a window, one author a row, with what they posted", !$("people").hidden && people().length === 1 && people()[0].querySelector(".name").textContent === "Ann Smith" && !!people()[0].querySelector(".now"), $("people").textContent);
    const find = $("people").querySelector(".find");
    find.value = "Juan Maldacena"; find.dispatchEvent(new Event("input")); await sleep(50);
    check("a name that is not there yet is offered", people().length === 1 && people()[0].textContent.includes("Juan Maldacena") && !!people()[0].querySelector(".toggle.follow"));
    people()[0].querySelector(".toggle").click(); await sleep(200);
    check("and can be followed from the window", file().authors["maldacena|juan"].on === true);
    const f2 = $("people").querySelector(".find"); f2.value = ""; f2.dispatchEvent(new Event("input")); await sleep(50);
    people().find((p) => p.textContent.includes("Juan")).querySelector(".toggle").click(); await sleep(200);
    check("unfollowing keeps the row until the tab changes", file().authors["maldacena|juan"].on === false && people().some((p) => p.textContent.includes("Juan")));
    key("Escape"); await sleep(50);
    check("Escape closes the window", $("people").hidden);
    fakeDir.put("papurr-follows (1).json", JSON.stringify({ schema: 1, authors: { x: { name: "Bo Chen", on: true, at: "2099-01-01T00:00:00Z" } } }));
    check("a conflict copy of the sync is read together with the file", followedKeys(await readFollows(fakeDir)).has("chen|bo"));
    fakeDir.files.delete("papurr-follows (1).json");
    fakeDir.put("papurr-follows.json", "{{{");
    let refused = "";
    await setFollow(fakeDir, "Someone New", true).catch((e) => (refused = e.message));
    check("an unreadable file is never overwritten", refused !== "" && fakeDir.text("papurr-follows.json") === "{{{", refused);

    // ---- AI on (faked): relevance marks, low hidden, ratings, translation switch
    ai = { settings: { showEstimate: true, outputLang: "ja", model: "" }, form: { levelRank: "title" }, dir: fakeDir, needsAccess: false, stamp: "s",
      profile: { summary: "p", keywords: [], settings: { add: [], exclude: [] }, feedback: {} }, scores: { "2610.00003": { s: 80, model: "" }, "2610.00001": { s: 10, model: "" }, "2610.00002": { s: 45, model: "" } } };
    follows = emptyFollows();
    sortMode = "relevance";
    rearrange();
    render(); await sleep(100);
    check("by relevance: one list, a mark on each row, high first", titles().join() === "Newest on strings,Dark energy sums" && !!rows()[0].querySelector(".lv.high") && !!rows()[1].querySelector(".lv.medium"), titles().join("|"));
    check("low relevance is hidden behind one button", document.querySelector(".show-low").textContent.includes("1"));
    document.querySelector(".show-low").click(); await sleep(50);
    check("which shows them", titles().length === 3 && !!rowOf("lattice").querySelector(".lv.low"));
    check("three answers about the interest are offered", $("rate").querySelectorAll("button").length === 3);
    let asked = [];
    window.setReaction = async (dir, paper, value) => { asked.push([paper.id, value]); return value ? { [paper.id]: { v: value, at: "2026-10-09T00:00:00Z", t: paper.title } } : {}; };
    rowOf("lattice").click(); await sleep(50);
    $("rate").querySelector("button").click(); await sleep(150);
    check("an answer is saved; its mark changes and the row stays where it was", rows().indexOf(rowOf("lattice")) === 2 && asked[0][1] === "interested" && !!rowOf("lattice").querySelector(".lv.high") && $("rate").querySelector("button.on") !== null, JSON.stringify(asked));
    document.querySelector(".order-relevance").click(); await sleep(50);
    check("choosing the order again arranges by the answer", rows().indexOf(rowOf("lattice")) < 2, titles().join("|"));
    const prompt = buildRankPrompt({ profile: ai.profile, papers: [{ id: "x", title: "T" }], level: "title" });
    check("and is told to the next ranking", prompt.includes("match their interests") && prompt.includes("Yesterday's lattice"), prompt.slice(0, 600));
    check("without answers the prompt says nothing about them", !buildRankPrompt({ profile: { ...ai.profile, feedback: {} }, papers: [], level: "title" }).includes("ANSWERS"));
    check("translation is offered for an untranslated abstract", !!op("translate") && !$("phead").querySelector(".lang"));
    translations = { "2610.00001": { ja: { text: "要旨の訳", at: "2026-10-09T00:00:00Z", model: "m" } } };
    render(); await sleep(50);
    check("a kept translation replaces the abstract, with a switch", $("pbody").textContent === "要旨の訳" && $("phead").querySelectorAll(".lang button").length === 2 && !op("translate"), $("pbody").textContent);
    key("t"); await sleep(50);
    check("T exchanges it with the original", $("pbody").textContent.includes("Lattice"), $("pbody").textContent);
    $("phead").querySelectorAll(".lang button")[1].click(); await sleep(50);
    check("and the switch brings the translation back", $("pbody").textContent === "要旨の訳");
    // ---- the followed authors that cannot be had are not shown as "none"
    {
      const realPerm = fakeDir.queryPermission, realRead = window.readFollows, realDir = window.loadDir;
      window.loadDir = async () => fakeDir;
      fakeDir.queryPermission = async () => "prompt";
      await loadLibrary(); render(); await sleep(100);
      check("without access to the folder the page offers to allow it, also with AI off", !!document.querySelector(".folder-allow"), $("sidebody").textContent);
      fakeDir.queryPermission = async () => "granted";
      window.readFollows = async () => { throw new Error("The file is not downloaded"); };
      await loadLibrary(); render(); await sleep(100);
      check("a list that cannot be read is said, with the reason", !document.querySelector(".folder-allow") && document.querySelector(".follow-problem").textContent.includes("not downloaded"), $("sidebody").textContent);
      fakeDir.queryPermission = realPerm; window.readFollows = realRead;
      await loadLibrary(); render(); await sleep(100);
      check("and gone once it reads", !document.querySelector(".follow-problem"));
      window.loadDir = realDir;
    }

    // ---- a changed AI notice is said, not silent
    await chrome.storage.local.set({ ai: { enabled: true, consent: { version: AI_CONSENT_VERSION - 1, at: "x" } } });
    window.aiPlatform = async () => "mac";
    await loadAi(); render(); await sleep(100);
    check("with an old agreement the page says why the AI buttons are gone, with the way to Settings", ai === null && !!document.querySelector(".ai-stale a[href='options.html']") && !document.querySelector(".order-relevance"), $("sidebody").textContent);
    await chrome.storage.local.set({ ai: { enabled: false } });
    await loadAi(); render(); await sleep(100);
    check("with AI off nothing is said", !document.querySelector(".ai-stale"));

    // ---- coming back
    placeRestored = true;
    rowOf("lattice").click(); await sleep(50);
    savePlace();
    const kept = JSON.parse(localStorage.getItem("todayPlace"));
    check("leaving remembers the day, the chosen paper and the order of the rows", kept.chosen === "2610.00001" && !!kept.arranged && kept.ids.includes("2610.00001"), JSON.stringify(kept).slice(0, 300));
    rowOf("Newest on strings").click(); showLow = false; await sleep(50);
    await restorePlace(); await sleep(100);
    check("and coming back shows it as it was", chosen === "2610.00001" && showLow === true && head().includes("Yesterday's lattice"), chosen + " " + showLow);
    localStorage.removeItem("todayPlace");
  } catch (e) { results.push("EXCEPTION " + e.stack); }
  document.getElementById("test-out").textContent = results.join("\n");
})();
