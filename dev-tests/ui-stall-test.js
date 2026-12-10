// Chrome never answers about the papers folder (?stall in the harness): every page must say so, with the way out,
// instead of staying on "Loading..." (seen on a real Mac, 2026-12). Today's arXiv must still show its list.
(async () => {
  try {
    await sleep(3000);
    const page = (document.body.dataset.page || "open");
    const D = I18N[new URLSearchParams(location.search).get("lang") || "en"];
    const link = (el) => el && el.querySelector('a[href="options.html"]');
    if (page === "library" || page === "open") {
      const msg = document.getElementById("msg");
      check(page + ": says that Chrome does not answer about the folder, with a link to Settings", msg.textContent.startsWith(D["folder.stalled"]) && !!link(msg), msg.textContent);
    } else if (page === "today") {
      check("today: arXiv's list is shown although the folder never answers", document.querySelectorAll("#list .paper").length > 0, document.getElementById("msg").textContent + " | " + document.getElementById("list").textContent.slice(0, 80));
      const el = document.getElementById("folder-problem");
      check("today: the folder problem is said, with a link to Settings", !el.hidden && el.textContent.startsWith(D["folder.stalled"]) && !!link(el), el.textContent);
    } else if (page === "options") {
      const status = document.getElementById("folder-status");
      check("settings: the folder section says what to do", status.textContent === D["folder.stalled.here"], status.textContent);
      check("settings: the other sections are still filled", document.querySelectorAll("#sites li").length > 0 && !!document.getElementById("helper-status").textContent);
      fakeDir.name = "SecretFolderName";
      logProblem("library", new Error("could not read /Users/someone/Cloud/SecretFolderName/2301.12345v2.pdf of 10.1103/PhysRevD.1.2 at https://example.org/x?q=1"));
      await sleep(100);
      window.chosen = true;
      document.getElementById("diag-copy").click();
      await sleep(3000);
      const out = document.getElementById("diag-out").value;
      check("diagnostics: made although the folder never answers, and says which check got no answer", /^Papurr 9\.8\.7/.test(out) && /folder handle: ok/.test(out) && /folder permission: FAILED/.test(out) && /helper: ok/.test(out), out);
      check("diagnostics: the recorded error is there without folder, paths, paper numbers or addresses", /recent errors:/.test(out) && /library Error: could not read <path>/.test(out) && !/SecretFolderName|someone|2301\.12345|10\.1103|example\.org/.test(out), out);
      const s = scrubProblem('Failed on "A very long paper title about gravity" hep-th/9901001 a@b.org 1970A&A.....5...84Z', "");
      check("diagnostics: titles in quotes, old arXiv numbers, e-mail addresses and bibcodes are removed", !/gravity|9901001|a@b\.org|1970A/.test(s), s);
    }
    check(page + ": the problem is remembered for the diagnostic report", ((await chrome.storage.local.get("problemLog")).problemLog || []).some((p) => p.name === "StalledError"));
  } catch (e) { results.push("EXCEPTION " + e.stack); }
  document.getElementById("test-out").textContent = results.join("\n");
})();
