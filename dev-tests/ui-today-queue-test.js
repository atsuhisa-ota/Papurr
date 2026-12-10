// Ranking several days: one command at a time, the others wait in a queue (each from its own click), the page says which
// day is running, leaving asks first, and a failure or Cancel empties the queue.
(async () => {
  try {
    await sleep(3800);
    const ja = new URLSearchParams(location.search).get("lang") === "ja";
    const T = (en, jp) => (ja ? jp : en);
    const bar = () => document.getElementById("today-ai");
    const msg = () => document.getElementById("msg").textContent;
    const rankBtn = () => bar().querySelector("button.rank-btn");
    const cancelBtn = () => bar().querySelector("button.rank-cancel");
    const queued = () => [...bar().querySelectorAll(".rank-queue button")];
    const days = () => [...document.querySelectorAll("#today-days .tag")];
    const chip = (en, jp) => [...bar().querySelectorAll(".tag")].find((c) => c.textContent === T(en, jp));
    const ids = ["2610.00001", "2610.00002", "2610.00003", "2610.907", "2610.906", "2610.902"];
    const answer = () => lastPort.answer();
    chip("By relevance (AI)", "関連度順(AI)").click(); await sleep(100);
    const day1 = dayLabel("2026-10-07"), day2 = dayLabel("2026-10-06"), day3 = dayLabel("2026-10-02");
    const open = async (label) => { days().find((d) => d.textContent === label).click(); await sleep(250); };
    const latest = shownDate();

    hang = true; nextReply = scoresReply(ids.map((id) => [id, 50]));
    rankBtn().click(); await sleep(300);
    check("while the latest day is ranked, the status line names the day", document.querySelector(".status-line").textContent.includes(dayLabel(latest)), document.querySelector(".status-line").textContent);
    await open(day1);
    check("on another day the Cancel button says which day it would stop", cancelBtn() && cancelBtn().textContent.includes(dayLabel(latest)), cancelBtn() && cancelBtn().textContent);
    check("that day offers to join the queue, with its estimate; looking at it sends nothing", rankBtn() && rankBtn().textContent.includes(T("Add to queue", "順番待ちに追加")) && /~\d|約\d/.test(rankBtn().textContent) && connects === 1, rankBtn() && rankBtn().textContent);
    rankBtn().click(); await sleep(150);
    check("queued: listed with its day and size, the button is gone, still one command", queued().length === 1 && queued()[0].textContent.includes(day1) && !rankBtn() && connects === 1, bar().textContent);
    await open(day2); rankBtn().click(); await sleep(150);
    check("a second day joins behind the first", queued().length === 2 && queued()[1].textContent.includes(day2));
    queued()[1].click(); await sleep(100);
    check("a waiting day can be taken out again", queued().length === 1 && queued()[0].textContent.includes(day1));

    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    check("while something runs or waits, leaving the page asks first", unload.defaultPrevented && window.aiPendingRuns() === 2);
    const opened = []; window.open = (u) => opened.push(u);
    document.querySelector('.header-actions a[href="library.html"]').click(); await sleep(50);
    check("a link to another page opens in a new tab, so that the run goes on", opened.length === 1 && /library\.html$/.test(opened[0]), opened.join());
    check("the usage log already has the run, as running", (await getAiUsageShown()).slice(-1)[0].code === "running", JSON.stringify(await getAiUsageShown()));

    hang = false; answer(); await sleep(900);
    const scores = (await chrome.storage.local.get("aiScores")).aiScores.scores;
    check("when the first is done the queued day starts by itself, once, and both are scored", connects === 2 && !!scores["2610.00001"] && !!scores["2610.907"] && !scores["2610.906"] && lastPort.sent.prompt.includes("Kept from Oct 7") && !lastPort.sent.prompt.includes("Kept from Oct 6"), connects + " " + Object.keys(scores).join());
    check("nothing runs or waits any more: the page can be left", window.aiPendingRuns() === 0 && !cancelBtn() && !queued().length);
    check("the message names the day that was ranked", msg().includes(day1), msg());
    const log = await getAiUsageShown();
    check("each run is in the log once", log.length === 2 && log.every((e) => e.ok && e.code !== "running"), JSON.stringify(log));
    check("a run whose page went away shows as interrupted", await (async () => {
      await recordAiUsage({ id: "gone", at: new Date().toISOString(), kind: "rank", items: 3, ok: false, code: "running", tokens: 0 });
      return (await getAiUsageShown()).slice(-1)[0].code === "interrupted";
    })());

    // ---- Cancel empties the queue
    hang = true;
    await open(day2); rankBtn().click(); await sleep(250);
    await open(day3); rankBtn().click(); await sleep(150);
    check("(again: one running, one waiting)", connects === 3 && queued().length === 1);
    cancelBtn().click(); await sleep(400);
    check("Cancel stops the run and removes what was waiting: nothing more is sent", connects === 3 && !queued().length && window.aiPendingRuns() === 0 && msg().includes(T("waiting rankings were removed", "順番待ちの1件は取り消しました")), msg());

    // ---- a failure empties the queue
    nextReply = { ok: false, code: "limit", error: "usage limit" };
    rankBtn().click(); await sleep(100);
    await open(day2); rankBtn().click(); await sleep(150);
    hang = false; answer(); await sleep(600);
    check("a failed run removes what was waiting and says so; no retry", connects === 4 && !queued().length && msg().includes(T("usage limit", "利用上限")), connects + " " + msg());

    // ---- settings changed while waiting
    hang = true; nextReply = scoresReply(ids.map((id) => [id, 40]));
    await open(day3); rankBtn().click(); await sleep(250);
    await open(day2); rankBtn().click(); await sleep(150);
    const { ai: s } = await chrome.storage.local.get("ai");
    await chrome.storage.local.set({ ai: { ...s, model: "claude-opus-5-5" } }); await sleep(300);
    hang = false; answer(); await sleep(600);
    check("another model chosen meanwhile: the waiting day is not sent with it", connects === 5 && !queued().length && msg().includes(T("settings or the profile changed", "順番待ちは取り消しました")), connects + " " + msg());
  } catch (e) { results.push("EXCEPTION " + e.stack); }
  document.getElementById("test-out").textContent = results.join("\n");
})();
