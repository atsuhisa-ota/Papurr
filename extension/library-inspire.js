// INSPIRE inside the table Library (history 115): references, citing papers, searches and authors are listed in the same
// table, with the saved papers recognised. A "place" is where the list is: the library, or a list from INSPIRE; the trail
// above the list leads back. Only a click or Return sends a request, one at a time. Uses the globals of library.js and
// the API code of inspire.js.

let trail = [{ kind: "library" }];
let inspireMore = null; // INSPIRE results under the library's own: { hits, total, label }
let libraryQuery = ""; // what was in the search box when the library was left
let asking = false;
let askNumber = 0; // an answer that comes after the user went elsewhere is dropped
const recids = new Map(); // paper id -> INSPIRE record number
const getting = new Set(); // arXiv numbers being saved by "Get"

const place = () => trail[trail.length - 1];
const inLibrary = () => place().kind === "library";

// ---- INSPIRE's results as rows: a saved paper is the library's own; others are "remote" ----
function savedLookup() {
  const arxiv = new Map(), doi = new Map();
  for (const p of papers) {
    if (isArxivKey(p.id)) arxiv.set(p.id, p);
    if (p.doi) doi.set(String(p.doi).toLowerCase(), p);
  }
  return (hit) => (hit.arxiv && arxiv.get(hit.arxiv)) || (hit.doi && doi.get(hit.doi.toLowerCase())) || null;
}

function rowsOf(hits) {
  const saved = savedLookup();
  const seen = new Set();
  const rows = [];
  for (const hit of hits) {
    let p = saved(hit);
    if (p) recids.set(p.id, hit.recid);
    else {
      p = {
        id: hit.arxiv || (hit.doi ? "doi:" + hit.doi.toLowerCase() : "inspire:" + hit.recid),
        remote: true, arxiv: hit.arxiv, recid: hit.recid, title: hit.title, doi: hit.doi, year: hit.year, published: hit.journal,
        authors: hit.authors.slice(0, 20), authorCount: hit.authors.length, versions: {}, tags: [],
      };
    }
    if (!seen.has(p.id)) rows.push(p);
    seen.add(p.id);
  }
  return rows;
}

// ---- Requests ----
async function ask(request) {
  if (asking) return;
  asking = true;
  const mine = ++askNumber;
  msgEl.textContent = "";
  try {
    const show = await withBusy(tr("inspire.searching"), request);
    if (mine === askNumber) show();
  } catch (e) {
    if (mine === askNumber) msgEl.textContent = e.message || tr("inspire.err.network");
  } finally {
    if (mine === askNumber) asking = false;
  }
}
const dropRequest = () => {
  askNumber++;
  asking = false;
};

async function recidOf(p) {
  const known = p.recid || recids.get(p.id);
  if (known) return known;
  const query = p.remote ? (p.arxiv ? "eprint " + p.arxiv : p.doi ? "doi " + p.doi : "") : isArxivKey(p.id) ? "eprint " + p.id : p.doi ? "doi " + p.doi : "";
  const found = query ? (await fetchInspireSearch(query, 1, "mostrecent")).hits : [];
  if (!found.length || !found[0].recid) throw new Error(tr("lit.norecord"));
  recids.set(p.id, found[0].recid);
  return found[0].recid;
}

async function fillStep(step, order, page) {
  if (!step.query) {
    step.query = step.kind === "inspire" ? step.q : step.kind === "author" ? inspireAuthorQuery(step.name)
      : step.kind === "refs" ? inspireReferencesQuery(await recidOf(step.of)) : inspireCitedByQuery(await recidOf(step.of));
  }
  const got = await fetchInspireSearch(step.query, page, order);
  return () => {
    step.hits = (page > 1 ? step.hits : []).concat(got.hits);
    step.total = got.total;
    step.page = page;
    step.order = order;
  };
}

// ---- Going to places ----
function showPlace() {
  const here = place();
  searchEl.value = here.kind === "library" ? libraryQuery : here.kind === "inspire" ? here.q : "";
  searchEl.placeholder = tr(here.kind === "library" ? "search.ph.lib" : "search.ph.inspire");
  selected.clear();
  cursor = null;
  inspireMore = null;
  render();
  listEl.scrollTop = 0;
}

// Follow references, citing papers or an author (one step further on the trail), or start a search (a new trail).
function goTo(step) {
  ask(async () => {
    const apply = await fillStep(step, "mostrecent", 1); // (every new list starts with the newest)
    return () => {
      apply();
      if (inLibrary()) libraryQuery = searchEl.value;
      if (step.kind === "inspire") trail = [step];
      else trail.push(step);
      showPlace();
    };
  });
}

function backTo(index) {
  dropRequest();
  trail.length = index + 1;
  showPlace();
}

// The library, or the empty INSPIRE search of the left column.
function openLibraryPlace() {
  dropRequest();
  if (inLibrary()) return;
  trail = [{ kind: "library" }];
  searchEl.value = libraryQuery;
  searchEl.placeholder = tr("search.ph.lib");
  inspireMore = null;
  selected.clear();
  cursor = null;
}

function openInspirePlace() {
  dropRequest();
  if (inLibrary()) libraryQuery = searchEl.value;
  trail = [{ kind: "inspire", q: "", hits: [], total: 0 }];
  document.body.classList.remove("side-open");
  showPlace();
  searchEl.focus();
}

// INSPIRE's results under the library's own.
function alsoInspire(query, label) {
  ask(async () => {
    const got = await fetchInspireSearch(query, 1, "mostrecent");
    return () => {
      inspireMore = { hits: got.hits, total: got.total, label };
      render();
    };
  });
}

function reorder(order) {
  const step = place();
  if (step.order === order || !step.query) return;
  ask(async () => {
    const apply = await fillStep(step, order, 1);
    return () => {
      apply();
      render();
      listEl.scrollTop = 0;
    };
  });
}

function nextPage() {
  const step = place();
  ask(async () => {
    const apply = await fillStep(step, step.order, step.page + 1);
    return () => {
      apply();
      render();
    };
  });
}

// "Get": the PDF is saved in a background tab (the list stays as it is; the row becomes the saved paper when the saving
// tab says so). If the folder needs a permission prompt, the tab comes to the front.
async function getRemote(p) {
  if (!p.arxiv || getting.has(p.arxiv)) return;
  getting.add(p.arxiv);
  render();
  setTimeout(() => getting.delete(p.arxiv) && render(), 120000); // (a saving that never answers frees the button)
  let granted = false;
  try {
    granted = !!currentDir && (await folderPermission(currentDir)) === "granted";
  } catch (e) {}
  await saveInBackground({ id: p.arxiv }, granted);
}

// "Bib": the entry is read from INSPIRE and copied. The clipboard is handed a promise, so that the click still counts.
async function copyBib(p, button) {
  const busy = startBusy(tr("busy.fetching"));
  msgEl.textContent = "";
  try {
    const entry = recidOf(p).then(fetchInspireBibtex);
    if (typeof ClipboardItem === "function" && navigator.clipboard.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": entry.then((t) => new Blob([t], { type: "text/plain" })) })]);
      } catch (e) {
        await entry; // (say why the entry could not be read, if that was the reason)
        throw e;
      }
    } else await navigator.clipboard.writeText(await entry);
    msgEl.textContent = tr("inspire.bibtex.done");
    if (button) {
      button.textContent = "✓";
      button.classList.add("done");
      setTimeout(() => {
        button.textContent = tr("lit.bib");
        button.classList.remove("done");
      }, 1500);
    }
    setTimeout(() => msgEl.textContent === tr("inspire.bibtex.done") && (msgEl.textContent = ""), 3000);
  } catch (e) {
    msgEl.textContent = e.message || tr("inspire.err.network");
  } finally {
    endBusy(busy);
  }
}

// ---- The three buttons of a row (one menu when there is little room) ----
const hasRecordKey = (p) => (p.remote ? !!(p.recid || p.arxiv || p.doi) : isArxivKey(p.id) || !!p.doi);

const litActions = (p) => [
  ["refs", tr("lit.refs"), tr("lit.refs.tip"), () => goTo({ kind: "refs", of: p })],
  ["cited", tr("lit.cited"), tr("lit.cited.tip"), () => goTo({ kind: "cited", of: p })],
  ["bib", tr("lit.bib"), tr("inspire.bibtex.tip"), (button) => copyBib(p, button)],
];

function closeMenu() {
  for (const m of document.querySelectorAll(".lit-menu")) m.remove();
}

function litMenu(at, p) {
  closeMenu();
  const menu = node("div", "lit-menu");
  for (const [, , title, run] of litActions(p)) {
    const b = node("button", "", title);
    b.onclick = () => {
      closeMenu();
      run();
    };
    menu.append(b);
  }
  document.body.append(menu);
  const box = at.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(box.left, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(box.bottom + 4, innerHeight - menu.offsetHeight - 8)) + "px";
}
document.addEventListener("mousedown", (e) => !e.target.closest(".lit-menu") && closeMenu());

function litCell(p, cell, narrow) {
  cell.className = "lit";
  if (narrow) {
    const b = node("button", "lit-more", "⇄");
    b.title = tr("lit.menu");
    b.disabled = !hasRecordKey(p);
    b.onclick = () => litMenu(b, p);
    cell.append(b);
    return;
  }
  for (const [name, label, title, run] of litActions(p)) {
    const b = node("button", "lit-" + name, label);
    b.title = title;
    b.disabled = !hasRecordKey(p);
    b.onclick = () => run(b);
    cell.append(b);
  }
}

// ---- The trail above the list ----
function placeName(step) {
  if (step.kind === "library") return tr("lib.title");
  if (step.kind === "inspire") return step.q ? tr("trail.search", { q: step.q }) : tr("lib.inspire.place");
  if (step.kind === "author") return tr("trail.author", { name: step.name });
  const p = step.of;
  const first = (p.authors || [])[0];
  const year = p.year || (p.journal && p.journal.year) || "";
  const name = first ? surname(first) + ((p.authors || []).length > 1 ? " et al." : "") + (year ? " (" + year + ")" : "") : p.title || p.id;
  return tr(step.kind === "refs" ? "trail.refs" : "trail.cited", { p: name });
}

function renderTrail(rows) {
  const el = document.getElementById("trail");
  el.hidden = inLibrary();
  el.textContent = "";
  if (el.hidden) return;
  trail.forEach((step, i) => {
    if (i) el.append(node("span", "sep", "›"));
    const last = i === trail.length - 1;
    const part = node(last ? "span" : "button", last ? "here" : "crumb", placeName(step));
    part.title = part.textContent;
    if (!last) part.onclick = () => backTo(i);
    el.append(part);
  });
  if (place().kind === "author") el.append(followStar(place().name));
  if (!rows.length) return;
  const right = node("span", "right");
  right.append(node("span", "", tr("trail.saved", { n: rows.filter((p) => !p.remote).length, total: rows.length })));
  for (const [order, key] of [["mostrecent", "inspire.sort.recent"], ["leastrecent", "inspire.sort.oldest"]]) {
    const b = node("button", "order" + (place().order === order ? " on" : ""), tr(key));
    b.onclick = () => reorder(order);
    right.append(b);
  }
  el.append(right);
}
