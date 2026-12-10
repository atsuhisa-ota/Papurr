// Authors the user follows (history 117). Today's arXiv lists their papers on top; the Library offers a star on the author
// filter. The list is a small file in the papers folder, so that all computers share it; conflict copies of a sync are
// read together (the newer change of each author wins). Nothing is sent anywhere. No DOM here.
const FOLLOWS_FILE = "papurr-follows.json";
const FOLLOWS_SCHEMA = 1;
const FOLLOWS_MAX = 5000; // authors kept
const isFollowsCopyName = (name) => /^papurr-follows.+\.json$/i.test(name); // "papurr-follows (1).json", ...

const authorPlain = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\./g, " ").replace(/\s+/g, " ").trim();

// A name as its family name and its given names, each marked when it is only an abbreviation ("J.", "J", "Yu.").
// "Juan Maldacena" and "Maldacena, Juan" read alike; a collaboration is its whole name.
function nameParts(name) {
  const plain = authorPlain(name);
  if (/collaboration/.test(plain)) return { family: plain, given: [] };
  const raw = String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\./g, ". ").replace(/\s+/g, " ").trim();
  const comma = raw.indexOf(",");
  const words = (text) => text.split(" ").filter(Boolean);
  const family = comma >= 0 ? words(raw.slice(0, comma)) : words(raw).slice(-1);
  const given = comma >= 0 ? words(raw.slice(comma + 1)) : words(raw).slice(0, -1);
  return {
    family: (family.pop() || "").replace(/\./g, ""),
    given: given.map((w) => ({ text: w.replace(/[.\-]/g, ""), short: w.endsWith(".") || w.replace(/[.\-]/g, "").length === 1 })).filter((g) => g.text),
  };
}

// What an author is stored under: the family name and the given names as written.
function authorKey(name) {
  const { family, given } = nameParts(name);
  return family ? family + "|" + given.map((g) => g.text).join(" ") : "";
}

// Full given names must agree; where one side only has an abbreviation, that is all that can be compared. A middle
// name that one side leaves out does not matter. (Namesakes cannot be told apart.)
function sameParts(a, b) {
  if (!a.family || a.family !== b.family || !a.given.length !== !b.given.length) return false;
  return a.given.slice(0, b.given.length).every((x, i) => {
    const y = b.given[i];
    return x.short || y.short ? (x.short && y.text.startsWith(x.text)) || (y.short && x.text.startsWith(y.text)) || (x.short && y.short && x.text[0] === y.text[0]) : x.text === y.text;
  });
}
const samePerson = (a, b) => sameParts(nameParts(a), nameParts(b));

// A test "is this name one of these?", quick enough for every author of a day's list.
function nameMatcher(names) {
  const byFamily = new Map();
  for (const name of names) {
    const parts = nameParts(name);
    if (!byFamily.has(parts.family)) byFamily.set(parts.family, []);
    byFamily.get(parts.family).push(parts);
  }
  return (name) => {
    const parts = nameParts(name);
    return (byFamily.get(parts.family) || []).some((other) => sameParts(parts, other));
  };
}

const emptyFollows = () => ({ schema: FOLLOWS_SCHEMA, authors: {} });

// A synced file is read defensively: anything odd is left out.
function sanitizeFollows(raw) {
  if (!raw || typeof raw !== "object" || raw.schema !== FOLLOWS_SCHEMA || !raw.authors || typeof raw.authors !== "object") return null;
  const authors = {};
  for (const a of Object.values(raw.authors).slice(0, FOLLOWS_MAX)) {
    if (!a || typeof a.name !== "string" || typeof a.at !== "string") continue;
    const name = a.name.replace(/\s+/g, " ").trim().slice(0, 200);
    const key = authorKey(name);
    if (key) authors[key] = { name, on: a.on !== false, at: a.at.slice(0, 30) };
  }
  return { schema: FOLLOWS_SCHEMA, authors };
}

function mergeFollows(a, b) {
  const authors = { ...a.authors };
  for (const [key, entry] of Object.entries(b.authors)) if (!authors[key] || entry.at > authors[key].at) authors[key] = entry;
  return { schema: FOLLOWS_SCHEMA, authors };
}

// null: there is no such file; "unreadable": there is one that cannot be read (it is then never overwritten).
async function readFollowsFile(dir, name) {
  let text;
  try {
    text = await (await (await dir.getFileHandle(name)).getFile()).text();
  } catch (e) {
    if (e.name === "NotFoundError") return null;
    throw e;
  }
  try {
    return sanitizeFollows(JSON.parse(text)) || "unreadable";
  } catch (e) {
    return "unreadable";
  }
}

async function readFollows(dir) {
  let all = emptyFollows();
  const main = await readFollowsFile(dir, FOLLOWS_FILE);
  if (main && main !== "unreadable") all = main;
  for (const name of (await listFiles(dir)).filter(isFollowsCopyName)) {
    const copy = await readFollowsFile(dir, name).catch(() => null);
    if (copy && copy !== "unreadable") all = mergeFollows(all, copy);
  }
  return all;
}

// Follow (on) or stop following; the change is computed from the stored list, under a lock.
function setFollow(dir, name, on, now = new Date()) {
  const change = async () => {
    if ((await readFollowsFile(dir, FOLLOWS_FILE)) === "unreadable") throw new Error(tr("follow.unreadable", { name: FOLLOWS_FILE }));
    const all = await readFollows(dir);
    const key = authorKey(name);
    if (!key) return all;
    const at = now.toISOString();
    if (on) all.authors[key] = { name: name.trim(), on: true, at };
    else {
      // (every followed spelling that this name stands for, e.g. a click on "J. Smith" for the followed "John Smith")
      const matching = Object.entries(all.authors).filter(([, a]) => a.on && samePerson(a.name, name));
      for (const [k, a] of matching) all.authors[k] = { name: a.name, on: false, at };
      if (!matching.length) all.authors[key] = { name: name.trim(), on: false, at };
    }
    const writable = await (await dir.getFileHandle(FOLLOWS_FILE, { create: true })).createWritable();
    await writable.write(JSON.stringify(all, null, 1));
    await writable.close();
    return all;
  };
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("papurr-follows", change) : change();
}

const followedNames = (follows) => Object.values(follows.authors).filter((a) => a.on).map((a) => a.name);
const followedKeys = (follows) => new Set(Object.entries(follows.authors).filter(([, a]) => a.on).map(([key]) => key));
const followMatcher = (follows) => nameMatcher(followedNames(follows));
