// "Add from a reading list" (history 127): paste a list, Papurr finds the papers on INSPIRE, the user checks them, and
// only then they are saved (arXiv's PDF) and tagged; papers already saved only get the tag. Uses readlist.js, the INSPIRE
// code of inspire.js and the globals of library.js. No AI. One request at a time, spaced out.

let listRun = null; // the open window: { stopped, busy, rows, tag, text }
const LIST_SEARCH_GAP = () => (window.LIST_GAP === undefined ? 700 : window.LIST_GAP);
const LIST_SAVE_GAP = () => (window.LIST_GAP === undefined ? 15000 : window.LIST_GAP); // (arXiv's robots.txt: Crawl-delay 15)
const listWait = (ms) => new Promise((r) => setTimeout(r, ms));
const listBox = () => document.getElementById("listwin");
const listWindowOpen = () => !!listRun;

function openReadingList() {
  listRun = { stopped: false, busy: false, rows: [], tag: [...selectedTags][0] || "", text: "" };
  drawPaste();
  listBox().hidden = false;
}

function closeReadingList() {
  if (!listRun) return;
  listRun.stopped = true; // (what was saved stays; nothing more is asked or saved)
  listRun = null;
  listBox().hidden = true;
  listBox().textContent = "";
}

function listFrame() {
  const box = node("div", "box");
  const head = node("div", "list-head");
  const close = node("button", "close", "\u00d7");
  close.title = tr("import.close");
  close.onclick = closeReadingList;
  head.append(node("b", "", tr("readlist.title")), close);
  const body = node("div", "list-body");
  const foot = node("div", "list-foot");
  box.append(head, body, foot);
  listBox().textContent = "";
  listBox().append(box);
  return { body, foot };
}

function drawPaste(message) {
  const run = listRun;
  const { body, foot } = listFrame();
  const tag = node("input", "list-tag");
  tag.value = run.tag;
  tag.placeholder = tr("readlist.tag.ph");
  tag.oninput = () => (run.tag = tag.value);
  const text = node("textarea", "list-text");
  text.value = run.text;
  text.placeholder = tr("readlist.text.ph");
  text.oninput = () => (run.text = text.value);
  body.append(node("label", "", tr("readlist.tag")), tag, text, node("p", "status", tr("readlist.sent")));
  const status = node("span", "status", message || "");
  const read = node("button", "list-read primary", tr("readlist.read"));
  read.onclick = () => {
    if (!run.tag.trim()) return void (status.textContent = tr("readlist.tag.missing"));
    const items = parseReadingList(run.text);
    if (!items.length) return void (status.textContent = tr("readlist.nothing"));
    lookUp(run, items);
  };
  foot.append(status, read);
}

// Every item is looked up on INSPIRE, one request at a time. An error stops it (nothing is retried).
async function lookUp(run, items) {
  run.busy = true;
  const { body, foot } = listFrame();
  const status = node("span", "status");
  const stop = node("button", "list-stop", tr("common.cancel"));
  let cancelled = false;
  stop.onclick = () => (cancelled = true);
  body.append(node("p", "", tr("inspire.searching")));
  foot.append(status, stop);
  let first = true;
  const search = async (query) => {
    if (!first) await listWait(LIST_SEARCH_GAP());
    first = false;
    return (await fetchInspireSearch(query, 1, "mostrecent")).hits;
  };
  const rows = [];
  try {
    for (const [i, item] of items.entries()) {
      if (run.stopped || cancelled) break;
      status.textContent = tr("readlist.looking", { n: i + 1, total: items.length });
      const match = item.unread ? { status: "notfound", hit: null } : await matchListItem(item, search);
      rows.push({ item, ...match });
    }
  } catch (e) {
    run.busy = false;
    if (!run.stopped) drawPaste(e.message);
    return;
  }
  run.busy = false;
  if (run.stopped) return;
  if (cancelled) return drawPaste();
  // one row a paper; which are saved already
  const saved = savedLookup();
  const seen = new Set();
  run.rows = [];
  for (const r of rows) {
    const key = r.hit ? r.hit.recid : r.item.line;
    if (seen.has(key)) continue;
    seen.add(key);
    r.have = r.hit ? saved(r.hit) : null;
    r.can = !!r.hit && (!!r.have || !!r.hit.arxiv); // (without an arXiv version there is no PDF Papurr can fetch)
    r.on = r.can && r.status === "ok";
    run.rows.push(r);
  }
  drawRows(run);
}

function listRow(run, r, redraw) {
  const el = node("div", "list-row " + r.status + (r.done ? " done" : ""));
  const tick = node("input");
  tick.type = "checkbox";
  tick.checked = r.on;
  tick.disabled = !r.can || run.busy || r.done;
  tick.onchange = () => {
    r.on = tick.checked;
    redraw();
  };
  const mark = node("span", "mark", r.done ? "\u2713" : r.status === "ok" ? "\u2713" : r.status === "check" ? "?" : "\u00d7");
  mark.title = tr(r.status === "ok" ? "readlist.status.ok" : r.status === "check" ? "readlist.status.check" : "readlist.status.notfound");
  const main = node("div", "what");
  if (r.hit) {
    const title = node("a", "title");
    title.href = "https://inspirehep.net/literature/" + r.hit.recid;
    title.target = "_blank";
    title.append(textWithMath(r.hit.title));
    const names = (r.hit.authors || []).slice(0, 3).map((a) => surname(a)).join(", ") + ((r.hit.authors || []).length > 3 ? " et al." : "");
    main.append(title, node("div", "sub", [names, r.hit.arxiv || r.hit.doi, r.have ? tr("readlist.have") : r.can ? "" : tr("readlist.nopdf")].filter(Boolean).join(" \u00b7 ")));
  } else main.append(node("div", "sub", tr(r.item.unread ? "readlist.unread" : "readlist.status.notfound")));
  if (r.status !== "ok") main.append(node("div", "pasted", (r.wrongNumber ? tr("readlist.wrongnumber", { n: r.item.arxiv }) + " " : "") + r.item.line));
  if (r.error) main.append(node("div", "pasted problem", r.error));
  el.append(tick, mark, main);
  return el;
}

function drawRows(run, message) {
  const old = listBox().querySelector(".list-body");
  const top = old ? old.scrollTop : 0;
  const { body, foot } = listFrame();
  const count = (f) => run.rows.filter(f).length;
  body.append(node("p", "list-sum", tr("readlist.sum", { n: run.rows.length, ok: count((r) => r.status === "ok"), check: count((r) => r.status === "check"), none: count((r) => r.status === "notfound"), have: count((r) => r.have) })));
  const redraw = () => drawRows(run);
  for (const r of run.rows) body.append(listRow(run, r, redraw));
  body.scrollTop = top;
  const status = node("span", "status", message || "");
  const back = node("button", "list-back", tr("readlist.back"));
  back.onclick = () => drawPaste();
  const chosen = run.rows.filter((r) => r.on && !r.done);
  const save = node("button", "list-save primary", tr("readlist.save", { n: chosen.length, tag: run.tag.trim() }));
  save.disabled = !chosen.length;
  save.onclick = () => saveList(run);
  if (run.busy) {
    const stop = node("button", "list-stop", tr("readlist.stop"));
    stop.onclick = () => {
      run.halt = true;
      stop.disabled = true;
    };
    foot.append(status, stop);
  } else foot.append(status, back, save);
}

// arXiv's PDF of one paper into the folder, with the tag. A file of that name already there is used, never overwritten.
async function saveListPaper(dir, id, meta, tag) {
  const { latestVersion, ...about } = meta;
  const name = safeFileName(id) + (latestVersion || "") + ".pdf";
  if (!(await existingPdf(dir, name))) {
    const res = await fetchTimed("https://arxiv.org/pdf/" + id + (latestVersion || ""));
    if (!res.ok) throw new Error(tr("dl.failed", { status: res.status }));
    const blob = await res.blob();
    if ((await blob.slice(0, 5).text()) !== "%PDF-") throw new Error(tr("readlist.notpdf"));
    await writePdf(dir, name, blob);
  }
  await updateIndex(dir, async (index) => {
    const entry = (index[id] = index[id] || { ...about, added: new Date().toISOString(), versions: {} });
    entry.versions[latestVersion || UNVERSIONED] = name;
    await absorbDoiEntry(dir, index, id, about.doi);
    withTag(entry, tag);
    touch(entry);
  });
}

function withTag(entry, tag) {
  const tags = entry.tags || [];
  if (!tags.some((t) => sameTag(t, tag))) entry.tags = [...tags, tag];
}

async function saveList(run) {
  const todo = run.rows.filter((r) => r.on && !r.done);
  if (!todo.length || run.busy) return;
  const dir = currentDir;
  try {
    if ((await dir.requestPermission({ mode: "readwrite" })) !== "granted") return drawRows(run, tr("err.noaccess"));
  } catch (e) {
    return drawRows(run, tr("err.generic", { msg: e.message }));
  }
  const tag = spelledTag(run.tag);
  run.busy = true;
  run.halt = false;
  drawRows(run);
  let done = 0, failed = 0;
  const busy = startBusy(tr("busy.saving"));
  try {
    // those saved already only get the tag (one write for all)
    const here = todo.filter((r) => r.have);
    if (here.length) {
      await updateIndex(dir, (index) => {
        for (const r of here) {
          const entry = index[r.have.id];
          if (!entry) continue;
          withTag(entry, tag);
          touch(entry);
        }
      });
      for (const r of here.filter((x) => hasPdf(x.have))) {
        r.done = true;
        done++;
      }
    }
    const missing = todo.filter((r) => !r.done && r.hit.arxiv);
    let about = new Map();
    for (let i = 0; i < missing.length; i += 50) { // (50 numbers a request: a long list would make the address too long)
      try {
        for (const [id, meta] of await fetchMetadataBatch(missing.slice(i, i + 50).map((r) => r.hit.arxiv))) about.set(id, meta);
      } catch (e) {
        if (e.status === 403 || e.status === 429 || e.status === 503 || e.unreachable) break; // (the same server: not asked again)
      } // (arXiv's API refuses at times: INSPIRE's title and authors are used)
    }
    for (const [i, r] of missing.entries()) {
      if (run.stopped || run.halt) break;
      if (i) await listWait(LIST_SAVE_GAP());
      if (run.stopped || run.halt) break;
      if (listRun === run) drawRows(run, tr("readlist.saving", { n: i + 1, total: missing.length }));
      const meta = about.get(r.hit.arxiv) || { title: r.hit.title, authors: (r.hit.authors || []).slice(0, MAX_AUTHORS), authorCount: (r.hit.authors || []).length, doi: (r.hit.doi || "").toLowerCase(), latestVersion: null };
      try {
        await saveListPaper(dir, r.hit.arxiv, meta, tag);
        r.done = true;
        r.error = "";
        done++;
      } catch (e) {
        r.error = e.message;
        failed++;
      }
    }
  } catch (e) {
    failed++;
    if (listRun === run) msgEl.textContent = tr("err.generic", { msg: e.message });
  }
  endBusy(busy);
  run.busy = false;
  await reloadQuietly();
  if (listRun === run) drawRows(run, tr("readlist.done", { n: done, tag }) + (failed ? " " + tr("readlist.failed", { n: failed }) : ""));
}

// Leaving while papers are being saved asks first.
window.addEventListener("beforeunload", (e) => {
  if (!listRun || !listRun.busy) return;
  e.preventDefault();
  e.returnValue = "";
});
