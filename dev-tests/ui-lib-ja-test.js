// Japanese interface: every marked text is translated, and texts built by scripts are Japanese too.
(async () => {
  try {
    await sleep(300);
    const ja = I18N.ja;
    const bad = [...document.querySelectorAll("[data-i18n]")].filter((el) => el.textContent !== ja[el.dataset.i18n]);
    check("every data-i18n text is Japanese", bad.length === 0, bad.map((e) => e.dataset.i18n + "=" + e.textContent).join("|"));
    const badPh = [...document.querySelectorAll("[data-i18n-placeholder]")].filter((el) => el.placeholder !== ja[el.dataset.i18nPlaceholder]);
    check("placeholders are Japanese", badPh.length === 0, badPh.map((e) => e.placeholder).join("|"));
    const badTitle = [...document.querySelectorAll("[data-i18n-title]")].filter((el) => el.title !== ja[el.dataset.i18nTitle]);
    check("tooltips are Japanese", badTitle.length === 0, badTitle.map((e) => e.title).join("|"));
    check("page language attribute", document.documentElement.lang === "ja");
    check("the header names every page in Japanese", [...document.querySelectorAll(".header-actions a")].map((a) => a.textContent).join("|") === "ライブラリ|今日のarXiv|INSPIRE|設定|使い方");
    check("empty state in Japanese", document.querySelector(".empty") && document.querySelector(".empty").textContent.includes("ライブラリはまだ空です"), document.getElementById("list").textContent);

    seed({
      "2301.00001": entry("Alpha strings", { tags: ["strings"], versions: { v1: "a1.pdf" }, journal: { file: "j.pdf", name: "JHEP", year: 2023 } }),
      "2301.00002": entry("Beta branes", { tags: ["strings"] }),
    });
    ["a1.pdf", "j.pdf", "Betabranesv1.pdf"].forEach((f) => fakeDir.put(f, "%PDF-"));
    document.getElementById("rebuild").click(); await sleep(400);
    const msg = document.getElementById("msg").textContent;
    check("paper count and index summary in Japanese", document.getElementById("count").textContent === "2件" && msg.includes("追加0件、削除0件"), msg);
    check("column names and views in Japanese", [...document.querySelectorAll(".col-sort")].map((b) => b.firstChild.textContent).join("|") === "著者|タイトル|arXiv" && document.getElementById("views").textContent.includes("すべての論文") && document.getElementById("views").textContent.includes("最近開いた") && document.getElementById("views").textContent.includes("タグなし"), document.getElementById("views").textContent);
    const p = [...document.querySelectorAll(".paper")].find((el) => el.textContent.includes("Alpha"));
    check("journal icon tooltip in Japanese", p.querySelector("a.jnl").title.includes("ジャーナル版") && p.querySelector("a.jnl").title.includes("右クリックで削除"), p.querySelector("a.jnl").title);
    check("version delete item in Japanese", [...p.querySelector("select.ver").options].pop().textContent === "v1を削除…", [...p.querySelector("select.ver").options].pop().textContent);
    check("INSPIRE parts in Japanese", document.querySelector("#db-inspire .name").textContent === "INSPIRE検索" && p.querySelector(".lit button").title.length > 0 && document.getElementById("search").placeholder.includes("Return"), document.getElementById("search").placeholder);
    check("new tag item in Japanese", document.querySelector("#taglist .new-tag .name").textContent === "新しいタグ");

    // confirm / prompt texts
    let asked = "";
    window.confirm = (m) => { asked = m; return false; };
    window.prompt = (m) => { asked = m; return null; };
    { const v = p.querySelector("select.ver"); v.value = "@delete"; v.dispatchEvent(new Event("change")); } await sleep(100);
    check("delete confirmation in Japanese", asked.includes("「Alpha strings」から削除しますか?") && asked.includes("a1.pdf"), asked);
    const row = document.querySelector("#taglist .side-tag");
    check("tag buttons in Japanese", row.querySelector(".rename").title === "名前を変更" && row.querySelector(".delete").title === "削除");
    row.querySelector(".rename").click(); await sleep(50);
    check("rename prompt in Japanese", asked.includes("タグ「strings」の新しい名前"), asked);
    row.querySelector(".delete").click(); await sleep(50);
    check("tag delete confirmation in Japanese", asked.includes("タグ「strings」を2件の論文から削除しますか?"), asked);

    // damaged index -> recovery box in Japanese
    fakeDir.files.delete("index.json.bak");
    fakeDir.put("index.json", "{{{broken");
    document.getElementById("rebuild").click(); await sleep(400);
    const rec = document.getElementById("recovery").textContent;
    check("recovery box in Japanese", rec.includes("壊れているため、読み込めません") && rec.includes("PDFファイルは無事です") && rec.includes("バックアップから復元") && rec.includes("ファイルから作り直す"), rec);

    // folder missing -> message with a link in Japanese
    fakeDir.getFileHandle = async () => { const e = new Error("gone"); e.name = "NotFoundError"; throw e; };
    document.getElementById("rebuild").click(); await sleep(300);
  } catch (e) { results.push("EXCEPTION " + e.stack); }
  document.getElementById("test-out").textContent = results.join("\n");
})();
