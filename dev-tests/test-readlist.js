// Reading a pasted reading list (history 127): extension/readlist.js, no network (node, sandboxed vm).
// reading-list-sample.txt is a real answer of a chat AI (public references and comments).
const fs = require("fs"), vm = require("vm"), assert = require("assert"), path = require("path");
const ctx = vm.createContext({ console, Math, JSON, Object, Array, Set, Map, String, Number, RegExp, Promise });
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "extension", "readlist.js"), "utf8"), ctx);
const g = (n) => vm.runInContext(n, ctx);
const results = [];
async function test(name, fn) { try { await fn(); results.push("ok   " + name); } catch (e) { results.push("FAIL " + name + "\n     " + e.stack.split("\n").slice(0, 3).join("\n     ")); process.exitCode = 1; } }
const parse = (t) => JSON.parse(JSON.stringify(g("parseReadingList")(t)));
const sample = fs.readFileSync(path.join(__dirname, "reading-list-sample.txt"), "utf8");
const hit = (title, authors, arxiv) => ({ recid: 1, title, authors, arxiv, doi: "" });
(async () => {
  await test("the sample gives its 23 papers; headings and comments are not papers", () => {
    const items = parse(sample);
    assert.strictEqual(items.length, 23);
    assert.ok(items.every((i) => i.arxiv || i.journal || i.doi), JSON.stringify(items.filter((i) => !i.arxiv && !i.journal)));
    assert.strictEqual(items.filter((i) => i.arxiv).length, 7);
  });
  await test("numbers, journal references (also JCAP's month form) and titles are read", () => {
    const items = parse(sample);
    assert.deepStrictEqual([items[0].arxiv, items[0].journal, items[0].title], ["astro-ph/9501024", "Phys.Rev.Lett.,74,1912", "Thermally induced density perturbations in the inflation era"]);
    assert.strictEqual(items[7].journal, "JCAP,1109,033");
    assert.strictEqual(items.find((i) => /Das,/.test(i.authors)).journal, "Phys.Rev.D,99,063514"); // (inside a comment line)
  });
  await test("other ways of writing: markdown, links, a number on its own line, year in the middle", () => {
    const items = parse("- **Warm Little Inflaton** (2016), https://arxiv.org/abs/1604.08838v2\n2. Berera, *Warm inflation*, PRL 75 (1995) 3218\n[3] K. Berghaus et al., “Minimal warm inflation” (2020)\n    arXiv:1910.07525\n* Smith, Something without quotes or numbers, 2019\nJust a sentence about 2020.\ndoi: 10.1103/PhysRevD.55.3346");
    assert.deepStrictEqual(items.map((i) => i.arxiv), ["1604.08838", "", "1910.07525", "", ""]);
    assert.strictEqual(items[1].journal, "Phys.Rev.Lett.,75,3218");
    assert.strictEqual(items[1].title, "Warm inflation");
    assert.strictEqual(items[3].unread, true);
    assert.strictEqual(items[4].doi, "10.1103/PhysRevD.55.3346");
  });
  const item = { line: "", title: "Minimal warm inflation", arxiv: "1910.07524", doi: "", journal: "", authors: "K. V. Berghaus, P. W. Graham, " };
  const right = hit("Minimal Warm Inflation", ["Berghaus, Kim V.", "Graham, Peter W."], "1910.07525");
  const other = hit("A study of something else entirely", ["Doe, Jane"], "1910.07524");
  await test("a number that belongs to another paper is not believed: the title finds the right one, to be checked", async () => {
    const asked = [];
    const m = await g("matchListItem")(item, async (q) => { asked.push(q); return q.startsWith("eprint") ? [other] : [right]; });
    assert.deepStrictEqual([m.status, m.hit.arxiv, m.wrongNumber], ["check", "1910.07525", true]);
    assert.strictEqual(asked.length, 2);
  });
  await test("a right number with the right title is matched at once", async () => {
    const asked = [];
    const m = await g("matchListItem")({ ...item, arxiv: "1910.07525" }, async (q) => { asked.push(q); return [right]; });
    assert.deepStrictEqual([m.status, asked.length], ["ok", 1]);
  });
  await test("a slightly wrong title is to be checked; nothing found is said so", async () => {
    const m = await g("matchListItem")({ line: "", title: "Scalar perturbations from warm inflation", arxiv: "", doi: "", journal: "Phys.Rev.D,69,083525", authors: "L. Hall, " }, async () => [hit("Scalar perturbation spectra from warm inflation", ["Hall, Lisa M.H."], "astro-ph/0305015")]);
    assert.strictEqual(m.status, "check");
    const none = await g("matchListItem")(item, async () => []);
    assert.deepStrictEqual([none.status, none.hit], ["notfound", null]);
  });
  console.log(results.join("\n"));
})();
