// A pasted reading list (e.g. an AI chat's answer), history 127: find the papers it means and check each on INSPIRE.
// No AI, no DOM, nothing sent here: `matchListItem` is given the function that searches.
// Chat AIs get details wrong, often the arXiv number (a real number of another paper), so a paper found by a number or a
// journal reference is "ok" only when its title or authors agree with what the line says; otherwise it is "check".

const LIST_ARXIV = /(?<![\d.])(\d{4}\.\d{4,5})(v\d+)?(?!\d)|(?<![a-z-])((?:astro-ph|hep-ph|hep-th|hep-ex|hep-lat|gr-qc|nucl-th|nucl-ex|cond-mat|quant-ph|math-ph|math|physics|nlin|cs|solv-int|alg-geom|q-alg|dg-ga|chao-dyn|patt-sol)(?:\.[A-Za-z-]{2,})?\/\d{7})/i;
const LIST_DOI = /\b10\.\d{4,9}\/[^\s\]"<>]+/;
// How journals are written in lists -> the name INSPIRE knows.
const LIST_JOURNALS = [
  ["Phys\\.?\\s?Rev\\.?\\s?Lett\\.?|PRL", "Phys.Rev.Lett."], ["Phys\\.?\\s?Rev\\.?\\s?D\\b|PRD", "Phys.Rev.D"], ["Phys\\.?\\s?Rev\\.?\\s?X\\b|PRX", "Phys.Rev.X"],
  ["Phys\\.?\\s?Rev\\.?\\s?([ABCE])\\b", "Phys.Rev."], ["Phys\\.?\\s?Lett\\.?\\s?B\\b|PLB", "Phys.Lett.B"], ["Nucl\\.?\\s?Phys\\.?\\s?B\\b|NPB", "Nucl.Phys.B"],
  ["Rep(?:t|ort)?s?\\.?\\s?(?:on\\s)?Prog(?:ress)?\\.?\\s?(?:in\\s)?Phys(?:ics)?\\.?", "Rept.Prog.Phys."], ["Phys\\.?\\s?Rept?\\.?|Physics Reports", "Phys.Rept."], ["Rev\\.?\\s?Mod\\.?\\s?Phys\\.?", "Rev.Mod.Phys."],
  ["JHEP", "JHEP"], ["JCAP", "JCAP"], ["Universe", "Universe"], ["Class\\.?\\s?(?:and\\s)?Quant(?:um)?\\.?\\s?Grav\\.?|CQG", "Class.Quant.Grav."], ["Eur\\.?\\s?Phys\\.?\\s?J\\.?\\s?C\\b|EPJC", "Eur.Phys.J.C"],
  ["Prog\\.?\\s?Theor\\.?\\s?Phys\\.?", "Prog.Theor.Phys."], ["PTEP", "PTEP"], ["Astrophys\\.?\\s?J\\.?\\s?Lett\\.?|ApJL", "Astrophys.J.Lett."], ["Astrophys\\.?\\s?J\\.?|ApJ", "Astrophys.J."],
  ["MNRAS|Mon\\.?\\s?Not\\.?\\s?R(?:oy)?\\.?\\s?Astron\\.?\\s?Soc\\.?", "Mon.Not.Roy.Astron.Soc."], ["Astron\\.?\\s?(?:&|and)?\\s?Astrophys\\.?", "Astron.Astrophys."], ["Ann(?:als)?\\.?\\s?(?:of\\s)?Phys(?:ics)?\\.?", "Annals Phys."],
  ["Commun\\.?\\s?Math\\.?\\s?Phys\\.?", "Commun.Math.Phys."], ["SciPost\\s?Phys\\.?", "SciPost Phys."],
];
function listJournalRef(line) {
  for (const [written, name] of LIST_JOURNALS) {
    const j = "(?<![A-Za-z])(?:" + written + ")";
    const letter = (m) => (name === "Phys.Rev." ? name + m : name);
    // "JCAP 09 (2011) 033": the volume INSPIRE knows is the year and month, 1109
    let m = new RegExp(j + "\\s*\\*{0,2}(\\d{2})\\*{0,2}\\s*\\((\\d{4})\\)\\s*,?\\s*(\\d{3,6})", "i").exec(line);
    if (m && (name === "JCAP" || name === "JHEP")) {
      const n = m.length - 3;
      return { at: m.index, q: name + "," + m[n + 1].slice(2) + m[n] + "," + m[n + 2] };
    }
    // "Phys. Rev. D 55, 3346" and "Phys. Rev. D 99 (2019) 063513"
    m = new RegExp(j + "\\s*\\*{0,2}[A-E]?(\\d{1,4})\\*{0,2}\\s*(?:,\\s*(?:no\\.\\s*\\d+,\\s*)?|\\(\\d{4}\\)\\s*,?\\s*)([A-Z]?\\d{2,6})\\b", "i").exec(line);
    if (m) {
      const found = m.slice(1);
      return { at: m.index, q: letter(found[0]) + "," + found[found.length - 2] + "," + found[found.length - 1] };
    }
  }
  return null;
}

// The title as marked in the line: in quotes, else in bold or italics.
function listTitle(line) {
  for (const re of [/["“「『]([^"”」』]{4,})["”」』]/, /\*\*([^*]{8,})\*\*/, /(?<![*\w])\*([^*]{8,})\*(?![*\w])/, /(?<!\w)_([^_]{8,})_(?!\w)/]) {
    const m = re.exec(line);
    if (m) return { title: m[1].replace(/[,.;:]\s*$/, "").trim(), at: m.index };
  }
  return null;
}

// The items of a pasted text, in order: { line, title, arxiv, doi, journal, authors }; a line that looks like a reference
// but gives nothing to search with is kept with `unread: true`, so that nothing is dropped without saying so.
function parseReadingList(text) {
  const items = [];
  let previous = -2; // the line number of the last item
  String(text || "").split(/\r?\n/).forEach((raw, number) => {
    const line = raw.replace(/^\s*(?:[-*•・]\s+|\[?\d{1,3}[\].)]\s+|\|)/, "").trim();
    if (!line) return;
    const doi = LIST_DOI.exec(line);
    const ax = LIST_ARXIV.exec(doi ? line.replace(doi[0], " ") : line);
    const journal = listJournalRef(line);
    const marked = listTitle(line);
    const year = /\((?:19|20)\d\d[a-z]?\)|\b(?:19|20)\d\d\b/.test(line);
    const ids = { arxiv: ax ? ax[1] || ax[3] : "", doi: doi ? doi[0].replace(/[).,;]+$/, "") : "", journal: journal ? journal.q : "" };
    const title = marked && (ids.arxiv || ids.doi || ids.journal || year) ? marked.title : "";
    // a line with only the number of the paper above it
    const rest = line.replace(LIST_DOI, "").replace(LIST_ARXIV, "").replace(/https?:\/\/\S*|arxiv|doi|abs|pdf|[\[\]():\s.,*-]/gi, "");
    const last = items[items.length - 1];
    if (!title && !journal && (ids.arxiv || ids.doi) && rest.length < 4 && last && number - previous <= 2 && !last.arxiv && !last.doi) {
      Object.assign(last, { arxiv: ids.arxiv, doi: ids.doi, unread: false });
      previous = number;
      return;
    }
    if (title || ids.arxiv || ids.doi || ids.journal) {
      const at = title ? marked.at : journal ? journal.at : ax ? line.indexOf(ax[0]) : line.length;
      items.push({ line, title, ...ids, authors: line.slice(0, at) });
      previous = number;
    } else if (/^\s*(?:[-*•・]|\[?\d{1,3}[\].)])\s+/.test(raw) && year && /,/.test(line) && line.length < 300) {
      items.push({ line, title: "", arxiv: "", doi: "", journal: "", authors: line, unread: true });
      previous = number;
    } else previous = -2; // (other text in between: a number further down does not belong to the paper above)
  });
  return items;
}

const listWords = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/<[^>]+>/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
function titleLikeness(written, real) {
  const a = new Set(listWords(written)), b = new Set(listWords(real));
  if (!a.size || !b.size) return 0;
  const both = [...a].filter((w) => b.has(w)).length;
  // (a subtitle left out still counts: every written word is there)
  return Math.max(both / Math.max(a.size, b.size), a.size >= 4 && both === a.size ? 0.8 : 0);
}
// Is the paper's first author (family name) named in the text before the title?
function firstAuthorNamed(hit, text) {
  const first = (hit.authors || [])[0];
  if (!first) return false;
  const family = listWords(first.includes(",") ? first.split(",")[0] : first).pop();
  return /collaboration/i.test(first) ? listWords(text).includes("collaboration") : listWords(text).includes(family);
}

// -> { status: "ok" | "check" | "notfound", hit, how: "arxiv" | "doi" | "journal" | "title", wrongNumber }
async function matchListItem(item, search) {
  const quoted = (t) => t.replace(/[\\"?():$^{}]/g, " ").replace(/\s+/g, " ").trim();
  const ways = [item.arxiv && ["arxiv", "eprint " + item.arxiv], item.doi && ["doi", "doi " + item.doi], item.journal && ["journal", "j " + item.journal], item.title && ["title", 't "' + quoted(item.title) + '"']].filter(Boolean);
  const named = /[A-Za-z]{2}/.test(item.authors || "");
  let best = null;
  for (const [how, query] of ways) {
    for (const hit of (await search(query)).slice(0, 5)) {
      const like = item.title ? titleLikeness(item.title, hit.title) : null;
      const author = firstAuthorNamed(hit, item.authors);
      let ok;
      if (like !== null) ok = (like > 0.75 && (author || !named)) || (!named && like > 0.9);
      else ok = how !== "title" && (author || !named);
      const score = (ok ? 10 : 0) + (like === null ? 0.5 : like) + (author ? 0.5 : 0);
      if (!best || score > best.score) best = { hit, how, ok, score };
    }
    if (best && best.ok) break;
  }
  if (!best || (best.how === "title" && best.score < 0.6)) return { status: "notfound", hit: null, how: "", wrongNumber: false };
  const wrongNumber = !!item.arxiv && best.hit.arxiv !== item.arxiv;
  return { status: best.ok && !wrongNumber ? "ok" : "check", hit: best.hit, how: best.how, wrongNumber };
}
