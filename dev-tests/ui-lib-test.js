(async () => {
  try {
    await sleep(300); // library.js main() has run
    // ---- seed and reload the list through the Update index path (also exercises show())
    seed({
      "2301.00001": entry("Alpha strings", { tags: ["strings"], versions: { v1: "a1.pdf", v2: "a2.pdf" } }),
      "2301.00002": entry("Beta branes", { tags: ["strings", "branes"] }),
      "hep-th/9901001": entry("Gamma duality"),
      "doi:10.1/zz": entry("Delta journal only", { doi: "10.1/zz", versions: {}, journal: { file: "d.pdf", name: "JHEP", year: 2023 } }),
    });
    ["a1.pdf", "a2.pdf", "Betabranesv1.pdf", "Gammadualityv1.pdf", "d.pdf"].forEach((f) => fakeDir.put(f, "%PDF-"));
    await sleep(50);
    document.getElementById("rebuild").click(); // loads papers from the seeded index
    await sleep(300);
    const papersShown = () => [...document.querySelectorAll(".paper")];
    check("list shows 4 papers", papersShown().length === 4, papersShown().length + " | " + document.getElementById("msg").textContent);
    check("a journal-only paper shows no arXiv number; its DOI is the label of the dash", (() => { const n = document.querySelector('.paper[data-id="doi:10.1/zz"] .number'); return n.textContent === "\u2014" && n.title === "DOI:10.1/zz"; })());

    const rowOf = (word) => papersShown().find((el) => el.querySelector("a.title").textContent.includes(word));
    const titlesShown = () => papersShown().map((el) => el.querySelector("a.title").textContent);
    const pickRow = (word, more) => rowOf(word).dispatchEvent(new MouseEvent("click", { bubbles: true, ...more }));
    const sideTag = (name) => [...document.querySelectorAll("#taglist .side-tag")].find((r) => r.dataset.tag === name);
    const newTag = () => document.querySelector("#taglist .new-tag");
    const countText = () => document.getElementById("count").textContent;

    check("one row a paper, with the family name of the author", rowOf("Alpha").querySelector(".authors").textContent === "Smith", rowOf("Alpha").querySelector(".authors").textContent);
    check("the count is shown in the search box", countText() === "4 papers", countText());

    // ---- add a NEW tag to the chosen row
    let typed = "newtag";
    window.prompt = () => typed;
    typed = "Empty one"; newTag().click(); await sleep(100);
    check("New tag without a chosen paper makes an empty tag, not written to index.json", sideTag("Empty one") && sideTag("Empty one").querySelector(".n").textContent === "0" && !fakeDir.text("index.json").includes("Empty one"));
    typed = "Renamed empty"; sideTag("Empty one").querySelector(".rename").click(); await sleep(100);
    check("an empty tag can be renamed", !sideTag("Empty one") && !!sideTag("Renamed empty"));
    pickRow("Alpha"); sideTag("Renamed empty").querySelector(".tick").click(); await sleep(200);
    check("ticking it for a paper saves it, and it is no longer kept apart", idx()["2301.00001"].tags.includes("Renamed empty") && (await chrome.storage.local.get("newTags")).newTags.length === 0, JSON.stringify(idx()["2301.00001"].tags));
    sideTag("Renamed empty").querySelector(".tick").click(); await sleep(200);
    typed = "gone soon"; selected.clear(); showChosen(); newTag().click(); await sleep(100);
    sideTag("gone soon").querySelector(".delete").click(); await sleep(100);
    check("an empty tag can be deleted", !sideTag("gone soon") && !(await chrome.storage.local.get("newTags")).newTags.length);
    typed = "newtag";
    pickRow("Gamma"); newTag().click(); await sleep(150);
    check("new tag saved in index.json", (idx()["hep-th/9901001"].tags || []).includes("newtag"), JSON.stringify(idx()["hep-th/9901001"].tags));
    check("the left column lists it with its count and ticks it for the chosen paper", sideTag("newtag") && sideTag("newtag").querySelector(".n").textContent === "1" && sideTag("newtag").querySelector(".tick").classList.contains("on"));
    check("tags are not shown in the rows", !rowOf("Gamma").textContent.includes("newtag"));

    // ---- same tag, different case -> reuses spelling, no duplicate
    pickRow("Alpha"); typed = "STRINGS"; newTag().click(); await sleep(100);
    check("existing tag in other case is not duplicated", JSON.stringify(idx()["2301.00001"].tags) === '["strings"]', JSON.stringify(idx()["2301.00001"].tags));
    pickRow("Gamma"); typed = "  Strings  "; newTag().click(); await sleep(150);
    check("adding existing tag spelled differently reuses the first spelling", idx()["hep-th/9901001"].tags.includes("strings") && !idx()["hep-th/9901001"].tags.includes("Strings"), JSON.stringify(idx()["hep-th/9901001"].tags));

    // ---- many quick additions in a row (no lost updates)
    pickRow("Beta");
    for (const t of ["t1", "t2", "t3"]) { typed = t; newTag().click(); }
    await sleep(300);
    check("rapid additions are all kept", ["t1", "t2", "t3"].every((t) => idx()["2301.00002"].tags.includes(t)), JSON.stringify(idx()["2301.00002"].tags));

    // ---- remove a tag with its tick box; add one to several papers at once; drag onto a tag
    pickRow("Gamma"); sideTag("newtag").querySelector(".tick").click(); await sleep(150);
    check("tag removed", !(idx()["hep-th/9901001"].tags || []).includes("newtag"));
    pickRow("Alpha"); pickRow("Delta", { metaKey: true });
    sideTag("t1").querySelector(".tick").click(); await sleep(200);
    check("a tick adds the tag to every chosen paper", idx()["2301.00001"].tags.includes("t1") && idx()["doi:10.1/zz"].tags.includes("t1"), JSON.stringify([idx()["2301.00001"].tags, idx()["doi:10.1/zz"].tags]));
    sideTag("t1").querySelector(".tick").click(); await sleep(200);
    check("and a second tick takes it from them (not from others)", !idx()["2301.00001"].tags.includes("t1") && !idx()["doi:10.1/zz"].tags && idx()["2301.00002"].tags.includes("t1"));
    const dt = new DataTransfer();
    rowOf("Delta").dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    sideTag("t3").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    rowOf("Delta").dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
    await sleep(200);
    check("a row dragged onto a tag gets it", JSON.stringify(idx()["doi:10.1/zz"].tags) === '["t3"]', JSON.stringify(idx()["doi:10.1/zz"].tags));

    // ---- filter by tag and by author (chips in the search box)
    sideTag("strings").querySelector("button.name").click(); await sleep(50);
    check("tag filter shows only tagged papers", papersShown().length === 3, papersShown().length);
    check("the filter is shown as a chip, and the count says how many of all", document.getElementById("chips").textContent.includes("Tag: strings") && countText() === "3 of 4 papers", countText());
    document.querySelector("#chips .chip-x").click(); await sleep(50);
    check("clear filter shows all", papersShown().length === 4);

    // ---- the views of the left column
    const viewBtn = (k) => document.querySelector('#views [data-view="' + k + '"]');
    viewBtn("untagged").click(); await sleep(50);
    check("view: no tag", papersShown().length === 0 && document.getElementById("list").textContent.includes("No papers match"), titlesShown().join());
    viewBtn("all").click(); await sleep(50);

    // ---- rename (merge) and delete a tag from the left column
    window.prompt = () => "BRANES2";
    sideTag("branes").querySelector(".rename").click(); await sleep(150);
    check("rename works across papers", (idx()["2301.00002"].tags || []).includes("BRANES2") && !idx()["2301.00002"].tags.includes("branes"), JSON.stringify(idx()["2301.00002"].tags));
    window.prompt = () => "strings";
    sideTag("t1").querySelector(".rename").click(); await sleep(150);
    check("renaming onto an existing tag merges (no duplicates)", idx()["2301.00002"].tags.filter((t) => t.toLowerCase() === "strings").length === 1, JSON.stringify(idx()["2301.00002"].tags));
    window.confirm = () => true;
    sideTag("t2").querySelector(".delete").click(); await sleep(150);
    check("delete tag removes it everywhere", !JSON.stringify(idx()).includes('"t2"'));

    // ---- versions: choose one (remembered on this computer), delete one
    const select = () => rowOf("Alpha").querySelector("select.ver");
    const href = () => rowOf("Alpha").querySelector("a.title").getAttribute("href");
    check("the version list offers the newest first and the title opens the newest", [...select().options].map((o) => o.value).filter(Boolean)[0] === "v2" && select().value === "v2" && href() === "open.html?id=2301.00001&local=1", href());
    select().value = "v1"; select().dispatchEvent(new Event("change")); await sleep(100);
    check("choosing a version makes the title open it", select().value === "v1" && href() === "open.html?id=2301.00001&v=v1", href());
    check("the choice is kept in the browser, not in index.json", (await chrome.storage.local.get("chosenVersions")).chosenVersions["2301.00001"].v === "v1" && !fakeDir.text("index.json").includes("chosen"));
    await chrome.storage.local.set({ chosenVersions: { "2301.00001": { v: "v1", newest: "v1" } } });
    document.getElementById("rebuild").click(); await sleep(300);
    check("a newer version saved after the choice takes over", select().value === "v2", select().value);
    select().value = "v1"; select().dispatchEvent(new Event("change")); await sleep(100);
    window.confirm = () => true;
    select().value = "@delete"; select().dispatchEvent(new Event("change")); await sleep(200);
    check("deleting v1 removes only that file", fakeDir.text("a1.pdf") === null && fakeDir.text("a2.pdf") !== null && Object.keys(idx()["2301.00001"].versions).join() === "v2", Object.keys(idx()["2301.00001"].versions).join());
    check("tags survive version deletion", (idx()["2301.00001"].tags || []).includes("strings"));
    // the journal PDF: the book icon opens it, a right-click deletes it; the last file takes the paper along
    const book = rowOf("Delta").querySelector("a.jnl");
    check("the book icon opens the saved journal version; others are dimmed", book.getAttribute("href") === "open.html?id=doi%3A10.1%2Fzz&journal=1" && !!rowOf("Beta").querySelector("span.jnl.off") && !rowOf("Delta").querySelector("select.ver"), book.getAttribute("href"));
    book.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await sleep(150);
    check("deleting the last file removes the paper", !idx()["doi:10.1/zz"] && papersShown().length === 3);

    // ---- search and sort
    const s = document.getElementById("search");
    const type = async (text) => { s.value = text; s.dispatchEvent(new Event("input")); await sleep(300); return titlesShown(); };
    check("one search box, no scope, and it says what can be typed", !document.getElementById("search-scope") && s.placeholder.startsWith("Keywords"), s.placeholder);
    check("keywords filter (debounced)", (await type("beta")).join() === "Beta branes");
    check("keywords also match tags", (await type("branes2")).length === 1);
    check("and the arXiv number, and authors", (await type("9901001")).join() === "Gamma duality" && (await type("smith")).length === 3);
    check("several keywords must all be there", (await type("smith gamma")).join() === "Gamma duality");
    check("INSPIRE syntax is recognised: 'or' joins two fields, and the count says how it was read", (await type("t beta or eprint 9901001")).length === 2 && countText().startsWith("INSPIRE syntax"), countText());
    check("INSPIRE syntax: brackets and 'and not'", (await type("(t alpha or t gamma) and not eprint 9901")).join() === "Alpha strings");
    check("a field with a colon, and find in front", (await type("t:alpha")).join() === "Alpha strings" && (await type("find a smith")).length === 3);
    check("a field word inside ordinary text is a keyword, not a field", !isInspireQuery("mass of a black hole") && !isInspireQuery("a") && !isInspireQuery("gamma") && isInspireQuery("ea ota, atsuhisa") && isInspireQuery("a weinberg and t constant"));
    check("a broken query does not fail", (await type("t (beta")).length <= 4);
    await type("");
    const column = (k) => document.querySelector('#list .head-row [data-col="' + k + '"] .col-sort');
    column("title").click(); await sleep(50); // ascending
    const titles = papersShown().map((el) => el.querySelector("a.title").textContent);
    check("sort by title ascending", JSON.stringify(titles) === JSON.stringify([...titles].sort()), titles.join("|"));
    column("title").click(); await sleep(50);
    check("a second click turns the order round", titlesShown().join("|") === [...titles].reverse().join("|"), titlesShown().join("|"));
    column("title").click(); await sleep(50);

    // ---- sorting by arXiv number leaves out journal-only papers (they have no arXiv number)
    const withJournal = { ...idx(), "doi:10.5/jj": entry("Journal only paper", { doi: "10.5/jj", versions: {}, journal: { file: "jj.pdf", name: "J", year: 2020 } }) };
    fakeDir.put("jj.pdf", "%PDF-"); seed(withJournal);
    document.getElementById("rebuild").click(); await sleep(300);
    check("journal-only paper is listed when sorting by title", papersShown().some((el) => el.textContent.includes("Journal only paper")));
    column("arxiv").click(); await sleep(50);
    check("sorting by arXiv number leaves out journal-only papers", !papersShown().some((el) => el.textContent.includes("Journal only paper")) && papersShown().length === 3, papersShown().length);
    column("title").click(); await sleep(50);
    check("and they are back with another sort", papersShown().some((el) => el.textContent.includes("Journal only paper")));
    delete withJournal["doi:10.5/jj"]; fakeDir.files.delete("jj.pdf"); seed(withJournal);
    document.getElementById("rebuild").click(); await sleep(300);

    // ---- the database icons: one letter each, in fixed places; the arXiv number links to arXiv
    const dbs = [...rowOf("Beta").querySelectorAll(".refs .db")];
    check("each row has I, A and D in fixed places (D dimmed without a DOI)", dbs.map((d) => d.textContent).join("") === "IAD" && dbs[0].getAttribute("href") === "https://inspirehep.net/arxiv/2301.00002" && dbs[2].classList.contains("off") && !dbs[2].hasAttribute("href"), dbs.map((d) => d.outerHTML).join());
    check("the arXiv number is the link to arXiv", rowOf("Beta").querySelector("a.number").getAttribute("href") === "https://arxiv.org/abs/2301.00002");

    // ---- PDFs added by hand: the library only points to Settings
    check("no note when every PDF is known", document.getElementById("import-banner").hidden);
    fakeDir.put("handmade.pdf", "%PDF-");
    document.getElementById("rebuild").click(); await sleep(300);
    const imp = document.getElementById("import-banner");
    check("no note before a rename run in Settings, even if PDFs are waiting", imp.hidden);
    await chrome.storage.local.set({ importNotice: true }); // (what a rename run that left files behind does)
    document.getElementById("rebuild").click(); await sleep(300);
    check("after such a run the library shows a note with a link to Settings", !imp.hidden && imp.textContent.includes("1") && !!imp.querySelector("a[href='options.html']"), imp.textContent);
    imp.querySelector("button.banner-x").click(); await sleep(100);
    check("the cross closes it", imp.hidden && (await chrome.storage.local.get("importNotice")).importNotice === false);
    document.getElementById("rebuild").click(); await sleep(300);
    check("and it stays closed although the PDFs are still there", imp.hidden);
    await chrome.storage.local.set({ importNotice: true });
    fakeDir.files.delete("handmade.pdf");
    document.getElementById("rebuild").click(); await sleep(300);
    check("the note goes away by itself when nothing is left", imp.hidden && (await chrome.storage.local.get("importNotice")).importNotice === false);

    // ---- Show in folder
    const revealBtn = rowOf("Beta").querySelector("button.reveal");
    check("each paper has a Show in folder icon", !!revealBtn && revealBtn.title.startsWith("Show in folder") && !!revealBtn.querySelector("svg"), revealBtn && revealBtn.title);
    revealBtn.click(); await sleep(100);
    const lastCall = (window.helperCalls || []).slice(-1)[0];
    check("it asks the helper to reveal the newest version", lastCall && lastCall.action === "reveal" && lastCall.file === "Betabranesv1.pdf" && !!lastCall.token, JSON.stringify(lastCall));
    window.helperReply = () => { throw new Error("Specified native messaging host not found."); };
    revealBtn.click(); await sleep(100);
    check("a missing helper is explained", document.getElementById("msg").textContent.includes("not found") && document.getElementById("msg").textContent.includes("Could not show the folder"), document.getElementById("msg").textContent);
    window.helperReply = null;

    // ---- notes: icon, "Add note", note-only papers, search scopes, filters, sort, delete keeps the note
    fakeDir.put("2301.00001.md", "<!-- papurr:summary date=2026-10-01 -->\nThe summary mentions Witten.\n<!-- /papurr:summary -->\n\n## Notes\n\nmy idea about anomalies\n");
    fakeDir.put("2301.00007.md", "## Notes\n\nonly a note\n");
    seed({ ...idx(), "2301.00001": { ...idx()["2301.00001"], note: "2301.00001.md" }, "2301.00007": entry("Eta note only", { versions: {}, note: "2301.00007.md" }) });
    document.getElementById("rebuild").click(); await sleep(300);
    const paperOf = rowOf;
    const icon = paperOf("Alpha").querySelector("button.note-btn");
    check("a paper with a note has a bright note icon (with a summary: marked)", !!icon && !icon.classList.contains("none") && icon.classList.contains("sum") && !!icon.querySelector("svg"), icon && icon.className);
    check("its tooltip says what the note holds", icon && icon.title.includes("summary") && icon.title.includes("your notes") && !icon.title.includes("why recommended"), icon && icon.title);
    check("no note excerpt in the list", !document.getElementById("list").textContent.includes("anomalies"));
    const beta = paperOf("Beta").querySelector("button.note-btn");
    check("a paper without a note has the faint icon that adds one", beta.classList.contains("none") && beta.title.startsWith("Add note"), beta.title);
    const opened = [];
    window.openNote = (p) => opened.push(noteUrl(p)); // (the real one navigates this tab to the note page)
    icon.click();
    check("the note icon opens the note page", opened.shift() === "note.html?id=2301.00001");
    beta.click();
    check("the faint icon opens the note page too (in this tab)", opened[0] === "note.html?id=2301.00002", opened.join());
    const eta = paperOf("Eta");
    const get = eta && eta.querySelector("a.get");
    check("a paper with only a note is listed, with Get beside the number", !!eta && eta.classList.contains("empty-pdf") && !!get && get.getAttribute("href") === "open.html?id=2301.00007" && !eta.querySelector("select.ver"), eta && eta.innerHTML);
    check("its title gets the PDF (in a new tab)", eta.querySelector("a.title").getAttribute("href") === "open.html?id=2301.00007" && eta.querySelector("a.title").target === "_blank");
    const before = papersShown().length;
    const search = async (text) => { s.value = text; s.dispatchEvent(new Event("input")); await sleep(500); return titlesShown(); };
    check("keywords find words in summaries and in the user's notes", JSON.stringify(await search("witten")) === '["Alpha strings"]' && JSON.stringify(await search("anomalies")) === '["Alpha strings"]', JSON.stringify(await search("witten")));
    check("an INSPIRE-syntax search does not look inside notes", (await search("a witten")).length === 0);
    await search("");
    viewBtn("note").click(); await sleep(50);
    check("view: with a note", JSON.stringify(titlesShown().sort()) === '["Alpha strings","Eta note only"]');
    viewBtn("summary").click(); await sleep(50);
    check("view: with a summary", papersShown().length === 1 && papersShown()[0].textContent.includes("Alpha"));
    // ---- the search and the filters are remembered (this computer only), and read back safely
    await search("smith");
    const viewSaved = () => JSON.parse(localStorage.getItem("libraryView") || "null");
    check("a search is remembered with the view (not in index.json)", viewSaved() && viewSaved().q === "smith" && viewSaved().filter === "summary" && !JSON.stringify(idx()).includes("smith\""), JSON.stringify(viewSaved()));
    s.value = ""; view = "all"; selectedTags.clear();
    localStorage.setItem("libraryView", JSON.stringify({ q: "alpha", scope: "tag", filter: "summary", tags: ["strings", 5, null, ""], authors: ["Ann Smith", 3] }));
    loadViewSettings(); refresh(); await sleep(50);
    check("the next visit starts where the last one ended (an old remembered scope is ignored)", s.value === "alpha" && view === "summary" && [...selectedTags].join() === "strings" && papersShown().length === 1, s.value + "|" + view);
    localStorage.setItem("libraryView", "{{not json");
    s.value = "keep"; loadViewSettings();
    check("a damaged memory is ignored", s.value === "keep");
    localStorage.setItem("libraryView", JSON.stringify({ q: 7, filter: "zzz", tags: "x" }));
    view = "note"; loadViewSettings();
    check("unknown views and odd values are ignored, nothing breaks", view === "note" && s.value === "keep");
    localStorage.removeItem("libraryView"); selectedTags.clear(); s.value = "";
    viewBtn("all").click(); await sleep(50);
    check("all papers are back", papersShown().length === before);
    // a note written in a note tab: the library reads its list again by itself
    fakeDir.put("2301.00002.md", "## Notes\n\nnew\n");
    await chrome.storage.local.set({ notesChanged: Date.now() }); await sleep(200);
    check("a note written in another tab appears without reloading", !paperOf("Beta").querySelector(".note-btn").classList.contains("none"));
    // Show in folder for a paper with only a note shows the note
    window.helperCalls = [];
    paperOf("Eta").querySelector("button.reveal").click(); await sleep(100);
    check("Show in folder of a note-only paper shows its note", (window.helperCalls[0] || {}).file === "2301.00007.md", JSON.stringify(window.helperCalls));
    // deleting the last PDF of a paper with a note keeps the paper and its note
    let asked = "";
    window.confirm = (m) => { asked = m; return true; };
    { const v = paperOf("Alpha").querySelector("select.ver"); v.value = "@delete"; v.dispatchEvent(new Event("change")); } await sleep(200);
    check("the delete question says the note is kept", asked.includes("note of this paper is kept"), asked);
    check("the paper stays with its note, now without a PDF", !!idx()["2301.00001"] && Object.keys(idx()["2301.00001"].versions).length === 0 && fakeDir.text("2301.00001.md") !== null && paperOf("Alpha").classList.contains("empty-pdf") && !!paperOf("Alpha").querySelector("a.get"), JSON.stringify(idx()["2301.00001"]));
    check("the index is written as schema 3", JSON.parse(fakeDir.text("index.json")).schemaVersion === 3);

    // ---- the time the index was last written, and the "My papers" filter (from INSPIRE, no AI)
    // ---- the status line: a "working" label never moves the page, however long, at any width
    {
      const line = document.querySelector("header + .status-line");
      const pos = () => [document.getElementById("search").getBoundingClientRect().top, document.querySelector("header").getBoundingClientRect().height, document.getElementById("list").getBoundingClientRect().top].join(",");
      const results = [];
      for (const width of ["1000px", "520px"]) {
        document.body.style.width = width;
        const before = pos();
        const token = startBusy("Downloading the PDF... a very long label that goes on and on ".repeat(4));
        await sleep(400);
        results.push([width, before, pos(), line && line.textContent.length > 0, line && line.title === line.textContent]);
        endBusy(token);
        await sleep(50);
        results.push([width, before, pos()]);
      }
      document.body.style.width = "";
      check("the status line is a row of its own under the header, there from the start", !!line && line.getAttribute("role") === "status" && line.getBoundingClientRect().height >= 18);
      check("a long working label (at 1000px and at 520px) moves nothing: search box, header and list stay where they were", results.every((r) => r[1] === r[2]) && results.filter((r) => r.length > 3).every((r) => r[3] && r[4]), JSON.stringify(results));
    }
    check("the library shows when the index was last updated", document.getElementById("index-time").textContent.startsWith("Index last updated:"), document.getElementById("index-time").textContent);
    check("My papers is a view in the left column", viewBtn("mine").querySelector(".name").textContent === "My papers");
    const inspireAsked = [];
    window.fetch = async (url) => { inspireAsked.push(String(url)); return { ok: true, status: 200, json: async () => ({ hits: { hits: [{ metadata: { arxiv_eprints: [{ value: "2301.00002" }], dois: [{ value: "10.1/ZZ" }] } }] } }) }; };
    const pick = async (v, ms) => { viewBtn(v).click(); await sleep(ms); };
    await pick("mine", 300);
    check("without an INSPIRE author page set, My papers says where to set it and asks nothing", inspireAsked.length === 0 && document.getElementById("msg").textContent.includes("INSPIRE") && papersShown().length === 0, document.getElementById("msg").textContent);
    await chrome.storage.local.set({ profileSettings: { url: "https://inspirehep.net/authors/1234567" } });
    await pick("all", 50);
    await pick("mine", 300);
    check("with it: the author's papers are read from INSPIRE once and only they are shown", inspireAsked.length === 1 && inspireAsked[0].includes("authors.recid%3A1234567") && papersShown().length === 1 && papersShown()[0].textContent.includes("Beta"), inspireAsked.join("|") + " | " + papersShown().map((x) => x.textContent.slice(0, 20)).join("|"));
    await pick("all", 50);
    await pick("mine", 100);
    check("the list is kept (no second request)", inspireAsked.length === 1);
    await pick("all", 50);

    // ---- a paper added from Today's arXiv ("Add to library"): the library answers and highlights it, even if hidden
    const ch = new BroadcastChannel("papurr");
    let answer = null;
    ch.onmessage = (e) => (answer = e.data);
    s.value = "alpha"; s.dispatchEvent(new Event("input")); await sleep(300); // (a search that hides the new paper)
    fakeDir.put("Thetaaddedv1.pdf", "%PDF-");
    seed({ ...idx(), "2301.00042": entry("Theta added", { versions: { v1: "Thetaaddedv1.pdf" } }) });
    ch.postMessage({ type: "added", id: "2301.00042" }); await sleep(300);
    const theta = paperOf("Theta");
    check("the library answers that it shows the paper", answer && answer.type === "shown" && answer.id === "2301.00042", JSON.stringify(answer));
    check("the new paper is listed and highlighted, the hiding search cleared", !!theta && theta.classList.contains("flash") && s.value === "", s.value);
    await sleep(4200);
    check("the highlight goes away after a few seconds", !paperOf("Theta").classList.contains("flash"));
    answer = null;
    ch.postMessage({ type: "show", id: "2301.00002" }); await sleep(300);
    check("asked to show a paper (In library in Today's arXiv), the library answers and highlights it", answer && answer.type === "shown" && answer.id === "2301.00002" && paperOf("Beta").classList.contains("flash"), JSON.stringify(answer));
    ch.close();

    // ---- a paper known only by its ADS bibcode (an old scanned article)
    fakeDir.put("1970A&A.....5...84Z.pdf", "%PDF-");
    seed({ ...idx(), "ads:1970A&A.....5...84Z": entry("Old scanned paper", { versions: {}, bibcode: "1970A&A.....5...84Z", journal: { file: "1970A&A.....5...84Z.pdf", bibcode: "1970A&A.....5...84Z", name: "A&A", year: 1970 } }) });
    document.getElementById("rebuild").click(); await sleep(300);
    const ads = paperOf("Old scanned paper");
    check("an ADS paper is listed with its bibcode, its journal version, and a link to its ADS page only", !!ads && ads.querySelector(".number").title === "ADS:1970A&A.....5...84Z" && [...ads.querySelectorAll("a.db")].map((a) => a.getAttribute("href")).join() === "https://ui.adsabs.harvard.edu/abs/1970A%26A.....5...84Z/abstract" && !!ads.querySelector("a.jnl") && ads.querySelector("a.jnl").title.includes("A&A 1970"), ads && ads.textContent);
    check("its title opens the saved scan", ads.querySelector("a.title").getAttribute("href") === "open.html?id=ads%3A1970A%26A.....5...84Z&local=1");

    // ---- lots of tags: bar limited, Show all + filter
    const many = {}; many["2301.00009"] = entry("Many tags", { tags: Array.from({ length: 30 }, (_, i) => "tag" + String(i).padStart(2, "0")) });
    fakeDir.put("Manytagsv1.pdf", "%PDF-");
    seed({ ...idx(), ...many });
    document.getElementById("rebuild").click(); await sleep(300);
    const barTags = () => document.querySelectorAll("#taglist .side-tag").length;
    check("every tag is in the left column", barTags() >= 30, barTags());
    const tf = document.getElementById("tag-filter");
    check("with many tags a box to narrow them appears", !tf.hidden);
    tf.value = "tag2"; tf.dispatchEvent(new Event("input"));
    check("it narrows the list", barTags() === 10, barTags());
    tf.value = ""; tf.dispatchEvent(new Event("input"));

    // ---- many papers: only 100 drawn first
    const big = {}; for (let i = 0; i < 250; i++) big["2302." + String(i).padStart(5, "0")] = entry("Paper number " + i);
    for (let i = 0; i < 250; i++) fakeDir.put("Papernumber" + i + "v1.pdf", "%PDF-");
    seed(big); document.getElementById("rebuild").click(); await sleep(400);
    check("only the first 100 papers are drawn", papersShown().length === 100, papersShown().length);
    document.querySelector(".show-more").click(); await sleep(50);
    check("Show more draws 200 more", papersShown().length === 250, papersShown().length);

    // ---- keys
    const key = (k, more) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...more }));
    document.activeElement.blur();
    key("ArrowDown"); key("ArrowDown");
    check("the arrow keys choose a row", document.querySelector(".paper.cur") === papersShown()[1] && document.querySelectorAll(".paper.sel").length === 1);
    key("ArrowDown", { shiftKey: true });
    check("with Shift they choose several", document.querySelectorAll(".paper.sel").length === 2);
    key("Escape");
    check("Escape lets go", !document.querySelector(".paper.cur, .paper.sel"));
    key("/");
    check("/ goes to the search box", document.activeElement === s);
    s.blur();

    // ---- column widths: dragged ones are kept; the right-hand columns stay at the right edge
    const lastRight = () => Math.round(papersShown()[0].getBoundingClientRect().right - papersShown()[0].lastElementChild.getBoundingClientRect().right);
    widths = { author: 90, title: 170 }; applyWidths();
    check("narrower columns leave the icons at the right edge", lastRight() === 14 && !!papersShown()[0].querySelector(":scope > .space"), lastRight());
    widths = { author: 900, title: 900 }; applyWidths();
    check("too wide ones are cut back: nothing sticks out", lastRight() === 14 && document.getElementById("list").scrollWidth <= document.getElementById("list").clientWidth + 1, lastRight());
    widths = {}; applyWidths();
    check("and automatic again", !papersShown()[0].querySelector(":scope > .space") && lastRight() === 14);

    // ---- adding by dropping: a link, a PDF
    const made = [];
    chrome.tabs.create = async (o) => made.push(o.url);
    let question = "";
    window.confirm = (m) => { question = m; return false; };
    await addDroppedLink("https://arxiv.org/abs/2405.01234v2");
    check("a dropped arXiv link asks first; No saves nothing", question.includes("arXiv:2405.01234v2") && made.length === 0, question);
    window.confirm = () => true;
    await addDroppedLink("https://arxiv.org/pdf/hep-th/9711200.pdf");
    check("Yes saves it through the open page", made.join() === "open.html?id=hep-th%2F9711200&save=1", made.join());
    await addDroppedLink("https://example.org/paper");
    check("other links are refused with a reason", made.length === 1 && document.getElementById("msg").textContent.includes("arXiv"));
    const pdf = (name, text) => ({ name, __text: text, size: text.length, text: async () => text, slice: (a, b) => ({ text: async () => text.slice(a, b) }), arrayBuffer: async () => Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer });
    await addDroppedPdf(pdf("notes.txt", "x"));
    check("only PDF files are taken", document.getElementById("msg").textContent.includes("PDF"));
    const realScan = window.identify;
    window.identify = () => ({ kind: "arxiv", id: "2405.00099", version: "v3", source: "stamp", sure: true });
    window.fetchMetadataBatch = async (ids) => new Map(ids.map((id) => [id, { title: "Dropped paper", authors: ["Cy Doe"], authorCount: 1 }]));
    const before2 = Object.keys(idx()).length;
    window.confirm = (m) => { question = m; return false; };
    await addDroppedPdf(pdf("my download.pdf", "%PDF-1.5 abc %%EOF"));
    check("a dropped PDF asks first, naming the copy; No writes nothing", question.includes("Dropped paper") && question.includes("2405.00099v3.pdf") && fakeDir.text("2405.00099v3.pdf") === null && Object.keys(idx()).length === before2, question);
    window.confirm = () => true;
    await addDroppedPdf(pdf("my download.pdf", "%PDF-1.5 abc %%EOF")); await sleep(200);
    check("Yes puts a copy into the folder, records it and shows it", fakeDir.text("2405.00099v3.pdf") === "%PDF-1.5 abc %%EOF" && idx()["2405.00099"].versions.v3 === "2405.00099v3.pdf" && !!rowOf("Dropped paper") && rowOf("Dropped paper").classList.contains("flash"), JSON.stringify(idx()["2405.00099"]));
    question = "";
    await addDroppedPdf(pdf("again.pdf", "%PDF-1.5 other %%EOF"));
    check("a paper that is saved already is not added or overwritten", question === "" && fakeDir.text("2405.00099v3.pdf") === "%PDF-1.5 abc %%EOF" && document.getElementById("msg").textContent.startsWith("Not added"), document.getElementById("msg").textContent);
    window.identify = realScan;

    // ---- INSPIRE inside the library (fake API)
    {
      const viewSavedQ = () => (JSON.parse(localStorage.getItem("libraryView") || "{}").q);
      fakeDir.files.clear(); // (Update index would pick up what earlier checks left in the folder)
      seed({
        "2301.00001": entry("Alpha strings", { versions: { v1: "i1.pdf" }, authors: ["Ann Smith"], doi: "10.5/alpha", journal: { file: "i1j.pdf", name: "JHEP", year: 2023 } }),
        "2301.00002": entry("Beta branes", { versions: { v1: "i2.pdf" }, authors: ["Bo Chen"] }),
      });
      ["i1.pdf", "i1j.pdf", "i2.pdf"].forEach((f) => fakeDir.put(f, "%PDF-"));
      document.getElementById("rebuild").click(); await sleep(400);
      const hit = (recid, title, arxiv, doi, authors) => ({ id: String(recid), metadata: { control_number: recid, titles: [{ title }], authors: (authors || ["Doe, Jane"]).map((full_name) => ({ full_name })), arxiv_eprints: arxiv ? [{ value: arxiv }] : [], dois: doi ? [{ value: doi }] : [], earliest_date: "1999-01-01" } });
      const asked = [];
      let fail = false;
      window.fetch = async (url) => {
        const u = new URL(url);
        asked.push(u.pathname + " " + (u.searchParams.get("q") || u.searchParams.get("format")) + " " + (u.searchParams.get("sort") || "") + " " + (u.searchParams.get("page") || ""));
        if (fail) return { ok: false, status: 500 };
        if (u.searchParams.get("format") === "bibtex") return { ok: true, status: 200, text: async () => "@article{Alpha:2023,\n}" };
        const q = u.searchParams.get("q");
        let hits = [hit(501, "Remote gravity", "2405.11111", "", ["Roe, Richard", "Doe, Jane"]), hit(502, "Alpha strings", "2301.00001", ""), hit(503, "Journal only remote", "", "10.9/j"), hit(504, "No identifiers remote", "", "")];
        if (q === "eprint 2301.00001") hits = [hit(502, "Alpha strings", "2301.00001")];
        if (q === "eprint 2301.00002") hits = [];
        return { ok: true, status: 200, json: async () => ({ hits: { total: q.startsWith("refersto") ? 60 : hits.length, hits } }) };
      };
      const copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => copied.push(t) } });
      window.ClipboardItem = undefined;
      const lit = (word, name) => rowOf(word).querySelector(".lit-" + name);
      const trailText = () => document.getElementById("trail").textContent;
      check("every row has Refs, Cited and Bib (or one menu in a narrow list)", !!rowOf("Alpha").querySelector(".lit button"), rowOf("Alpha").innerHTML);
      const wide = document.getElementById("list").clientWidth >= 860;
      if (!wide) { document.body.style.width = "1300px"; render(); }
      check("nothing was sent by showing the library", asked.length === 0, asked.join("|"));
      lit("Alpha", "refs").click(); await sleep(300);
      check("Refs asks for the record, then for its references", asked.length === 2 && asked[0].includes("eprint 2301.00001") && asked[1].includes("citedby:recid:502 mostrecent 1"), asked.join("|"));
      check("they are listed in the same table, with the way back above", papersShown().length === 4 && trailText().includes("References of Smith (2023)") && trailText().includes("1 of 4 saved"), trailText());
      check("the saved one is the library's own row; others are dimmed with Get", !rowOf("Alpha").classList.contains("remote") && !!rowOf("Alpha").querySelector("select.ver") && rowOf("Remote gravity").classList.contains("remote") && !!rowOf("Remote gravity").querySelector("button.get") && !rowOf("Journal only").querySelector("button.get") && !rowOf("Remote gravity").draggable);
      check("an INSPIRE name 'Last, First' is shown by the family name", rowOf("Remote gravity").querySelector(".authors").textContent === "Roe, Doe", rowOf("Remote gravity").querySelector(".authors").textContent);
      check("an unsaved title gets and opens it; a journal-only one leads to the DOI", rowOf("Remote gravity").querySelector("a.title").getAttribute("href") === "open.html?id=2405.11111" && rowOf("Journal only").querySelector("a.title").getAttribute("href") === "https://doi.org/10.9/j" && rowOf("No identifiers").querySelector("a.title").getAttribute("href") === "https://inspirehep.net/literature/504");
      check("column names do not sort INSPIRE's lists", !document.querySelector("#list .head-row button.col-sort"));
      const made = [];
      chrome.tabs.create = async (o) => made.push(o.url);
      rowOf("Remote gravity").querySelector("button.get").click(); await sleep(100);
      check("Get saves it in a background tab", made.join() === "open.html?id=2405.11111&save=1&quiet=1", made.join());
      fakeDir.put("2405.11111v1.pdf", "%PDF-");
      seed({ ...idx(), "2405.11111": entry("Remote gravity", { versions: { v1: "2405.11111v1.pdf" } }) });
      const ch2 = new BroadcastChannel("papurr"); ch2.postMessage({ type: "added", id: "2405.11111", quiet: true }); await sleep(300); ch2.close();
      check("once saved, the row becomes the library's paper, still in the list", !!rowOf("Remote gravity").querySelector("select.ver") && trailText().includes("2 of 4 saved") && papersShown().length === 4, trailText());
      lit("Remote gravity", "cited").click(); await sleep(300);
      check("from there one can go on: citing papers, with 25 more on request", asked[asked.length - 1].includes("refersto:recid:501") && trailText().includes("Citing") && !!document.querySelector("#list .show-more"), trailText() + " | " + asked.join("|"));
      document.querySelector("#list .show-more").click(); await sleep(300);
      check("the next page is asked", asked[asked.length - 1].endsWith("mostrecent 2"), asked[asked.length - 1]);
      [...document.querySelectorAll("#trail .order")][1].click(); await sleep(300);
      check("oldest first asks again from page 1", asked[asked.length - 1].endsWith("leastrecent 1"), asked[asked.length - 1]);
      const n = asked.length;
      document.querySelectorAll("#trail .crumb")[1].click(); await sleep(100);
      check("the trail leads back without a new request", asked.length === n && trailText().includes("References of") && !trailText().includes("Citing"), trailText());
      document.querySelector('#views [data-view="all"]').click(); await sleep(100);
      check("a view of the left column returns to the library", document.getElementById("trail").hidden && papersShown().length === 3, document.getElementById("trail").hidden + " " + titlesShown().join("|") + " | " + Object.keys(idx()));
      // Bib
      lit("Alpha", "bib").click(); await sleep(300);
      check("Bib copies the BibTeX and says so", copied.join().startsWith("@article{Alpha") && document.getElementById("msg").textContent.includes("copied") && lit("Alpha", "bib").textContent === "✓", document.getElementById("msg").textContent);
      lit("Beta", "refs").click(); await sleep(300);
      check("a paper INSPIRE does not know is said so, and the library stays", document.getElementById("msg").textContent.includes("no record") && document.getElementById("trail").hidden, document.getElementById("msg").textContent);
      // Return in the library search
      await sleep(1600);
      const before = asked.length;
      await type("alpha");
      check("typing sends nothing", asked.length === before);
      s.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await sleep(300);
      check("Return adds INSPIRE's results below, without what is listed above", asked[asked.length - 1].includes(" alpha ") && document.querySelector("#list .divider").textContent.includes("not listed above (3)") && papersShown().length === 4, (document.querySelector("#list .divider") || {}).textContent + " | " + papersShown().length);
      await type("");
      check("typing again takes them away", !document.querySelector("#list .divider") && papersShown().length === 3);
      // authors
      localStorage.setItem("inspireSort", "leastrecent");
      rowOf("Beta").querySelector(".authors .link").click(); await sleep(300);
      check("a click on an author lists their papers from INSPIRE at once, newest first, saved and unsaved in one list", asked[asked.length - 1].includes("ea Bo Chen") && asked[asked.length - 1].endsWith("mostrecent 1") && trailText().includes("Papers by Bo Chen") && !document.querySelector("#list .divider") && !document.querySelector("#list .offer") && !!rowOf("Remote gravity").querySelector("select.ver") && !!document.querySelector("#list .paper.remote"), asked[asked.length - 1] + " | " + trailText());
      const star = () => document.querySelector("#trail .chip-star");
      check("the list of an author carries a star", !!star() && star().textContent === "☆", document.getElementById("trail").innerHTML);
      star().click(); await sleep(150);
      check("a click follows the author (saved in the folder)", star().textContent === "★" && JSON.parse(fakeDir.text("papurr-follows.json")).authors["chen|bo"].on === true, fakeDir.text("papurr-follows.json"));
      star().click(); await sleep(150);
      check("and again unfollows", star().textContent === "☆" && JSON.parse(fakeDir.text("papurr-follows.json")).authors["chen|bo"].on === false);
      document.querySelector('#views [data-view="all"]').click(); await sleep(100);
      // the INSPIRE search of the left column
      await type("gamma");
      document.getElementById("db-inspire").click(); await sleep(100);
      check("INSPIRE search in the left column starts empty and waits for Return", papersShown().length === 0 && s.value === "" && document.getElementById("list").textContent.includes("press Return"));
      const m = asked.length;
      s.value = "a witten"; s.dispatchEvent(new Event("input")); await sleep(300);
      check("typing there sends nothing and does not filter", asked.length === m);
      s.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await sleep(300);
      check("Return searches INSPIRE", asked[asked.length - 1].includes("a witten") && papersShown().length === 4 && trailText().includes("a witten"));
      rowOf("Remote gravity").querySelector(".authors .link"); rowOf("Journal only").querySelector(".authors .link").click(); await sleep(300);
      check("there an author name asks INSPIRE for that author", asked[asked.length - 1].includes("ea Doe, Jane") && trailText().includes("Papers by Doe, Jane"), asked[asked.length - 1]);
      fail = true;
      document.getElementById("db-inspire").click(); await sleep(100);
      s.value = "x"; s.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await sleep(300);
      check("an error from INSPIRE is said in words", document.getElementById("msg").textContent.includes("500"), document.getElementById("msg").textContent);
      fail = false;
      document.querySelector('#views [data-view="all"]').click(); await sleep(100);
      check("back in the library, its own search text is there again", s.value === "gamma" && viewSavedQ() === "gamma", s.value);
      await type("");
      document.body.style.width = "";
      render();
    }

    // ---- adding from a pasted reading list (history 127): INSPIRE and arXiv faked
    {
      document.querySelector('#views [data-view="all"]').click(); await sleep(100);
      seed({ "2301.00001": entry("Alpha strings", { versions: { v1: "l1.pdf" }, authors: ["Ann Smith"] }) });
      fakeDir.put("l1.pdf", "%PDF-");
      document.getElementById("rebuild").click(); await sleep(400);
      window.LIST_GAP = 0;
      const realFetch = window.fetch, realBatch = window.fetchMetadataBatch, asked = [];
      const found = { "2301.00001": ["Alpha strings", "Smith, Ann"], "2405.00002": ["Beta waves", "Chen, Bo"] };
      window.fetch = async (url) => {
        asked.push(String(url));
        if (String(url).startsWith("https://arxiv.org/pdf/")) return { ok: true, status: 200, blob: async () => ({ __text: "%PDF-1.7 test", slice: () => ({ text: async () => "%PDF-" }) }) }; // (a real Blob is not read in step with the test clock)
        const q = new URL(url).searchParams.get("q");
        const id = Object.keys(found).find((x) => q.includes(x));
        const hits = id ? [{ id: "9", metadata: { control_number: Number(id.slice(-1)) + 10, titles: [{ title: found[id][0] }], authors: [{ full_name: found[id][1] }], arxiv_eprints: [{ value: id }] } }] : [];
        return new Response(JSON.stringify({ hits: { total: hits.length, hits } }));
      };
      window.fetchMetadataBatch = async (ids) => new Map(ids.map((id) => [id, { title: found[id][0], authors: ["Bo Chen"], authorCount: 1, doi: "", latestVersion: "v2" }]));
      document.querySelector("#taglist .from-list").click(); await sleep(50);
      const win = () => document.getElementById("listwin");
      check("a window to paste a list, saying what is sent", !win().hidden && !!win().querySelector("textarea") && win().textContent.includes("INSPIRE"), win().textContent);
      win().querySelector(".list-tag").value = "reading"; win().querySelector(".list-tag").dispatchEvent(new Event("input"));
      const area = win().querySelector("textarea");
      area.value = 'A. Smith, "Alpha strings," [2301.00001]\nB. Chen, "Beta waves," [2405.00002]\nC. Doe, "Never written," [2405.99999]';
      area.dispatchEvent(new Event("input"));
      win().querySelector(".list-read").click(); await sleep(600);
      const rowsNow = () => [...win().querySelectorAll(".list-row")];
      check("the papers are listed: matched, saved already, not found; nothing written yet", rowsNow().length === 3 && rowsNow()[0].textContent.includes("already saved") && rowsNow()[1].classList.contains("ok") && rowsNow()[2].classList.contains("notfound") && !idx()["2405.00002"] && !(idx()["2301.00001"].tags || []).length, win().textContent);
      check("the button says how many and which tag", win().querySelector(".list-save").textContent.includes("2") && win().querySelector(".list-save").textContent.includes("reading"));
      win().querySelector(".list-save").click();
      for (let i = 0; i < 60 && !win().querySelector(".list-back"); i++) await sleep(200); // (until the window is idle again)
      await sleep(200);
      check("then the PDF is saved and both get the tag", !!idx()["2405.00002"] && idx()["2405.00002"].versions.v2 === "2405.00002v2.pdf" && fakeDir.files.has("2405.00002v2.pdf") && idx()["2405.00002"].tags.join() === "reading" && idx()["2301.00001"].tags.join() === "reading", JSON.stringify(idx()) + " | " + win().textContent);
      check("one PDF was asked for: not the one saved already", asked.filter((u) => u.includes("arxiv.org/pdf")).length === 1, asked.join("|"));
      win().querySelector(".close").click(); await sleep(50);
      check("closing leaves the library, with the new paper in it", win().hidden && !!document.querySelector('.paper[data-id="2405.00002"]'), document.querySelectorAll(".paper").length);
      window.fetch = realFetch; window.fetchMetadataBatch = realBatch;
    }

    // ---- coming back: the list as it was left
    {
      document.querySelector('#views [data-view="all"]').click(); await sleep(100);
      const many = [...document.querySelectorAll(".paper")];
      placeRestored = true;
      many[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const mine = many[0].dataset.id;
      savePlace();
      cursor = null; selected.clear(); render();
      restorePlace(); await sleep(50);
      check("leaving and coming back keeps the chosen row", cursor === mine && selected.has(mine) && !!document.querySelector(".paper.cur"), cursor + " " + mine);
      localStorage.removeItem("libraryPlace"); cursor = null; selected.clear(); render();
    }

    // ---- damaged index -> recovery UI, nothing overwritten
    fakeDir.files.delete("index.json.bak"); // (earlier edits in this test created one)
    fakeDir.put("index.json", "{{{broken");
    document.getElementById("rebuild").click(); await sleep(300);
    check("damaged index shows the recovery box", !document.getElementById("recovery").hidden && document.getElementById("recovery").textContent.includes("damaged"));
    check("damaged file was not overwritten", fakeDir.text("index.json") === "{{{broken");
    check("restore button disabled without backup", [...document.querySelectorAll("#recovery button")][0].disabled === true);
    // with a backup: restore works and the list comes back
    fakeDir.put("index.json.bak", JSON.stringify({ schemaVersion: 2, papers: { "2301.00001": entry("Restored paper", { versions: { v1: "r.pdf" } }) } }));
    fakeDir.put("r.pdf", "%PDF-");
    document.getElementById("rebuild").click(); await sleep(300);
    const restoreBtn = [...document.querySelectorAll("#recovery button")][0];
    check("restore button enabled with a backup", restoreBtn.disabled === false);
    restoreBtn.click(); await sleep(400);
    check("restore brings the list back", papersShown().length === 1 && papersShown()[0].textContent.includes("Restored paper"), papersShown().length + " " + document.getElementById("msg").textContent);
    check("damaged file kept aside", fakeDir.text("index.damaged.json") === "{{{broken");
    // start over from files
    fakeDir.put("index.json", "{{{broken2}");
    window.confirm = () => true;
    document.getElementById("rebuild").click(); await sleep(300);
    [...document.querySelectorAll("#recovery button")][1].click(); await sleep(1500);
    check("start over rebuilds from the PDFs", Object.keys(idx()).length >= 0 && !document.getElementById("recovery").hidden === false, JSON.stringify(Object.keys(idx())));

    // ---- a note that never answers (a cloud still downloading it) must not hold the list back; overlapping reloads end in the newest state
    seed({ ...idx(), "2301.00001": { ...idx()["2301.00001"], note: "2301.00001.md" } });
    window.PAPURR_WAITS = { note: 150 };
    fakeDir.put("2301.00001.md", "## Notes\n\nchanged on another computer\n", Date.now() + 5000);
    const realHandle = fakeDir.getFileHandle.bind(fakeDir);
    fakeDir.getFileHandle = async (name, o) => {
      const h = await realHandle(name, o);
      if (!/\.md$/.test(name)) return h;
      const f = await h.getFile();
      return { ...h, getFile: async () => ({ ...f, text: () => new Promise(() => {}) }) };
    };
    const started = Date.now();
    await reloadQuietly();
    check("a note that does not answer is given up after a pause: the list is there", document.querySelectorAll("#list .paper").length >= 2 && Date.now() - started < 5000, document.querySelectorAll("#list .paper").length + " " + (Date.now() - started));
    fakeDir.getFileHandle = realHandle;
    delete window.PAPURR_WAITS;
    // two reloads at once: one reads, the other asks for one more reading after it; both calls end after the last
    const both = Promise.all([reloadQuietly(), reloadQuietly(), reloadQuietly()]);
    await both;
    check("calls that overlap are joined: the list is drawn and nothing is left running", document.querySelectorAll("#list .paper").length >= 2 && reloadRun === null, String(reloadRun));
  } catch (e) {
    results.push("EXCEPTION " + e.stack);
  }
  document.getElementById("test-out").textContent = results.join("\n");
})();
