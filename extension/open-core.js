// The work behind opening a paper, without any page: find the saved file, or fetch the PDF and save it (the folder and the
// index), for an arXiv paper, a journal PDF (DOI) or a scanned ADS article. Used by open.js (the page: it shows the messages
// and the PDF) and by background.js (quietly, with no tab: history 149). `say(text)` is told what is going on.
// `req` is what open.js reads from its address: { id, version, local, journal, save, doi, pdf, bibcode, title, authors, n, src }.
// No DOM here; common.js must be loaded first.

// Find the saved file to open: the given version, or the newest saved one if version is null.
async function findExisting(dir, id, version) {
  const entry = (await readIndex(dir))[id];
  if (!entry) return null;
  const key = version || sortedVersions(entry).pop();
  const file = entry.versions[key];
  if (!file) return null;
  try {
    return await dir.getFileHandle(file);
  } catch (e) {
    return null; // file was deleted by hand
  }
}

async function findJournal(dir, id) {
  const entry = (await readIndex(dir))[id];
  if (!entry || !entry.journal) return null;
  try {
    return await dir.getFileHandle(entry.journal.file);
  } catch (e) {
    return null;
  }
}

// Title and authors handed over in the address (by Today's arXiv), for when arXiv's API does not answer.
function givenMetadata(req) {
  const authors = (Array.isArray(req.authors) ? req.authors : []).filter((a) => typeof a === "string");
  const title = (req.title || "").trim();
  return title ? { title, authors: authors.slice(0, MAX_AUTHORS), authorCount: Math.max(Number(req.n) || 0, authors.length) } : {};
}

async function download(dir, id, version, known, req, say) {
  say(tr("dl.arxiv", { id, ver: version || "" }));
  const { latestVersion, ...meta } = known || (await fetchMetadata(id)); // (`known`: already asked in this same action)
  const target = version || latestVersion; // may be null if arXiv's API was unreachable
  if (!meta.title) Object.assign(meta, givenMetadata(req));
  const name = safeFileName(id) + (target || "") + ".pdf";
  let fileHandle = await existingPdf(dir, name, () => say(tr("dl.adopted", { name })));
  if (!fileHandle) {
    const res = await fetchTimed("https://arxiv.org/pdf/" + id + (target || ""));
    if (!res.ok) throw new Error(tr("dl.failed", { status: res.status }));
    fileHandle = await writePdf(dir, name, await res.blob());
  }

  await updateIndex(dir, async (index) => {
    const entry = (index[id] = index[id] || { ...meta, added: new Date().toISOString(), versions: {} });
    if (!entry.title && meta.title) Object.assign(entry, meta);
    entry.versions[target || UNVERSIONED] = name;
    // A journal-only entry for the same DOI (saved earlier) now belongs to this arXiv entry (with its tags and note).
    await absorbDoiEntry(dir, index, id, meta.doi);
    touch(entry);
  });
  return fileHandle;
}

// ---- When the publisher refuses the extension's own request ----
// Some publishers (bot protection, cookies) refuse a request that comes from the extension's page, although the same
// PDF opens when the link is followed on their site. Then the publisher's own page (the tab where the user clicked)
// is asked to fetch exactly that PDF, once: as a request of that site it carries the site's own cookies, like
// "open the PDF the normal way". Nothing else of the page is read or changed, and only a PDF of the same site is fetched.
const PAGE_FETCH_MAX = 40 * 1024 * 1024; // bytes

// Runs inside the publisher's page, in Chrome's separate world for extensions (it does not see the page's scripts).
async function pagePdfFetch(url, max) {
  try {
    const res = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(180000) });
    if (!res.ok) return { ok: false, status: res.status };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > max) return { ok: false, status: "toolarge" };
    if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") return { ok: false, status: "notpdf" };
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { ok: true, data: btoa(text) };
  } catch (e) {
    return { ok: false, status: "error" };
  }
}

const siteOf = (host) => host.split(".").slice(-2).join(".");

// The PDF as a Blob, fetched through the publisher's tab, or null (no tab, another site, refused, not a PDF, ...).
async function fetchThroughPage(tabId, pdfUrl) {
  if (!tabId || !chrome.scripting) return null;
  try {
    const tab = await chrome.tabs.get(tabId);
    const page = new URL(tab.url), pdf = new URL(pdfUrl);
    if (page.protocol !== "https:" || pdf.protocol !== "https:" || siteOf(page.hostname) !== siteOf(pdf.hostname)) return null;
    const [first] = await answerWithin(chrome.scripting.executeScript({ target: { tabId }, func: pagePdfFetch, args: [pdfUrl, PAGE_FETCH_MAX] }), waitMs("netTotal", 200000), tr("net.noanswer", { host: page.hostname }));
    const r = first && first.result;
    if (!r || !r.ok || typeof r.data !== "string") return null;
    return new Blob([Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))], { type: "application/pdf" });
  } catch (e) {
    return null; // the tab was closed, moved on, or the script could not run there
  }
}

// The PDF at `pdfUrl` as a Blob: the extension's own request, else (refused, or not a PDF) through the page where the link
// was clicked. Throws with the reason if neither works.
async function fetchPdf(pdfUrl, sourceTab, say) {
  let blob = null, refusal = "";
  try {
    const res = await fetchTimed(pdfUrl, { credentials: "include" });
    if (!res.ok) refusal = tr("dl.refused", { status: res.status });
    else {
      const b = await res.blob();
      if ((await b.slice(0, 5).text()) === "%PDF-") blob = b;
      else refusal = tr("dl.notpdf");
    }
  } catch (e) {
    refusal = e.message;
  }
  if (!blob) {
    say(tr("dl.viapage"));
    blob = await fetchThroughPage(sourceTab, pdfUrl);
    if (!blob) throw new Error(refusal);
  }
  return blob;
}

// Save a journal PDF under its DOI and link it to the arXiv entry of the same paper, if there is one.
async function downloadJournal(dir, doi, pdfUrl, req, say) {
  say(tr("dl.journal", { doi }));
  let name = journalFileName(doi);
  // Two different DOIs must never share a file name: add a short code if the name is taken by another paper.
  const taken = Object.values(await readIndex(dir)).some((e) => e.journal && e.journal.file === name && (e.journal.doi || e.doi || "").toLowerCase() !== doi);
  if (taken) name = name.replace(/\.pdf$/, "-" + shortHash(doi) + ".pdf");
  const fileHandle = (await existingPdf(dir, name, () => say(tr("dl.adopted", { name })))) || (await writePdf(dir, name, await fetchPdf(pdfUrl, req.src, say)));

  say(tr("open.lookup"));
  const [cr, arxiv] = await Promise.all([fetchJournalMetadata(doi), findArxivIdForDoi(doi)]);
  const key = arxiv || "doi:" + doi;

  // New paper: use arXiv's title/authors when the arXiv ID is known, otherwise Crossref's.
  let base = { title: cr.title, authors: cr.authors, authorCount: cr.authorCount };
  if (arxiv) {
    const { latestVersion, doi: _doi, ...meta } = await fetchMetadata(arxiv);
    if (meta.title) base = meta;
  }
  await updateIndex(dir, async (index) => {
    const entry = (index[key] = index[key] || { ...base, added: new Date().toISOString(), versions: {} });
    entry.doi = doi;
    entry.journal = { file: name, doi, name: cr.journalName, year: cr.year };
    if (arxiv) await absorbDoiEntry(dir, index, key, doi); // merge with an earlier journal-only entry (or a note-only one)
    touch(entry);
  });
  return { fileHandle, key };
}

// A scanned article of NASA ADS: kept under its bibcode ("ads:<bibcode>"), the PDF recorded like a journal version.
async function prepareAds(dir, req, say) {
  const key = "ads:" + req.bibcode;
  const handle = await findJournal(dir, key);
  if (handle) {
    say(tr("open.saved"));
    return { handle, key };
  }
  say(tr("dl.ads", { bibcode: req.bibcode }));
  const name = bibcodeFileName(req.bibcode);
  const fileHandle = (await existingPdf(dir, name, () => say(tr("dl.adopted", { name })))) || (await writePdf(dir, name, await fetchPdf(req.pdf, req.src, say)));
  const authors = (Array.isArray(req.authors) ? req.authors : []).filter((a) => typeof a === "string");
  await updateIndex(dir, (index) => {
    const entry = (index[key] = index[key] || { title: req.title || "", authors: authors.slice(0, MAX_AUTHORS), authorCount: authors.length, added: new Date().toISOString(), versions: {}, bibcode: req.bibcode });
    if (!entry.title && req.title) entry.title = req.title;
    entry.journal = { file: name, bibcode: req.bibcode, ...bibcodeJournal(req.bibcode) };
    touch(entry);
  });
  return { handle: fileHandle, key };
}

// Everything except showing the PDF. Returns { handle, key } (the file to show and the index key to mark as opened), or, for
// "save" (Add to library: nothing is shown), { saved: true, key }. `added`: the paper was fetched and saved just now.
async function prepareOpen(dir, req, say) {
  if (req.save && req.id) {
    let version = req.version, known = null;
    if (!version) {
      say(tr("open.checking"));
      known = await fetchMetadata(req.id);
      version = known.latestVersion;
    }
    if (!(await findExisting(dir, req.id, version))) await download(dir, req.id, version, known && known.title ? known : null, req, say);
    return { saved: true, key: req.id };
  }
  if (req.bibcode && req.pdf) return prepareAds(dir, req, say);
  if (req.doi) {
    const doi = req.doi.toLowerCase();
    const index = await readIndex(dir);
    for (const [key, entry] of Object.entries(index)) {
      if (entry.journal && (entry.journal.doi || entry.doi || "").toLowerCase() === doi) {
        const handle = await findJournal(dir, key);
        if (handle) {
          say(tr("open.saved"));
          return { handle, key };
        }
      }
    }
    const { fileHandle, key } = await downloadJournal(dir, doi, req.pdf, req, say);
    return { handle: fileHandle, key };
  }
  if (req.journal) {
    const handle = await findJournal(dir, req.id);
    if (!handle) throw new Error(tr("err.nojournal"));
    return { handle, key: req.id };
  }
  if (req.local) {
    const handle = (await findExisting(dir, req.id, null)) || (await findJournal(dir, req.id));
    if (!handle) throw new Error(tr("err.nofile"));
    say(tr("open.saved"));
    return { handle, key: req.id };
  }
  let version = req.version, known = null;
  if (!version) {
    // A link without a version means "the latest version": ask arXiv which one that is (the answer is used again
    // below if the paper has to be saved: one request, not two).
    say(tr("open.checking"));
    known = await fetchMetadata(req.id);
    version = known.latestVersion; // null if arXiv was unreachable
  }
  // If the latest version is unknown, fall back to the newest saved version.
  let handle = await findExisting(dir, req.id, version);
  let added = false;
  if (handle) say(tr("open.saved"));
  else {
    handle = await download(dir, req.id, version, known && known.title ? known : null, req, say);
    added = true;
  }
  return { handle, key: req.id, added };
}

// Tell the open Papurr pages that a paper was added (Today's arXiv ticks the paper it asked to be added and opened).
// `quiet`: the Library only reads its list again; otherwise it also comes to the front and shows the paper (history 150).
function announceAdded(id, quiet = true) {
  if (typeof BroadcastChannel !== "function") return;
  const channel = new BroadcastChannel("papurr");
  channel.postMessage({ type: "added", id, quiet });
  channel.close();
}
