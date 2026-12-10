// The colour theme (chosen in Settings; remembered in the browser) and the header shared by the pages: the page you are
// on is marked, and the "Handle PDF links" switch works on every page.
// Also the "working" indicator: while something takes time, the ring of the mark spins and a short label appears in
// the status line, a row of its own under the header that always keeps its height (so nothing moves when a label comes
// or goes; a label too long for the row ends in "…" and is shown in full as its tooltip).
const THEMES = ["auto", "light", "dark", "lavender", "rose", "plum", "midnight", "gray", "field", "dungeon", "sky", "cave", "crystal", "pocket", "cherry"]; // (auto: light or dark, as the system)
(function () {
  function load() {
    try {
      const t = localStorage.getItem("theme");
      return THEMES.includes(t) ? t : "auto";
    } catch (e) {
      return "auto";
    }
  }

  function apply(theme) {
    if (theme === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
  }

  apply(load()); // runs in <head>, before the page is drawn, so there is no flash

  // The whole extension has two user interfaces (chosen in Settings): the new one, and the legacy one from before
  // history 112. New: the Library is a table with INSPIRE inside it. Legacy: the card library (library-legacy.html), the
  // separate INSPIRE page and its link in every header. Every link says library.html or inspire.html; the page that does
  // not belong to the chosen interface hands over before it is drawn. <html data-ui> tells the style sheet.
  const ui = () => {
    try {
      return localStorage.getItem("uiEdition") === "legacy" ? "legacy" : "new";
    } catch (e) {
      return "new";
    }
  };
  const here = location.pathname.split("/").pop();
  function applyUi() {
    document.documentElement.setAttribute("data-ui", ui());
    if (ui() === "new") {
      if (here === "library-legacy.html") location.replace("library.html" + location.search + location.hash);
      if (here === "inspire.html") location.replace("library.html?place=inspire");
      if (here === "today-legacy.html") location.replace("today.html" + location.search + location.hash);
    } else {
      if (here === "library.html") location.replace("library-legacy.html" + location.search + location.hash);
      if (here === "today.html") location.replace("today-legacy.html" + location.search + location.hash);
    }
  }
  applyUi();
  window.currentUi = ui;
  window.setUi = (value) => {
    try {
      localStorage.setItem("uiEdition", value === "legacy" ? "legacy" : "new");
    } catch (e) {}
    applyUi();
  };
  window.addEventListener("storage", (e) => {
    if (e.key === "uiEdition") applyUi();
  });

  // Choose a theme (Settings); other open pages follow through the browser's storage event.
  window.setTheme = function (theme) {
    if (!THEMES.includes(theme)) return;
    try {
      localStorage.setItem("theme", theme);
    } catch (e) {}
    apply(theme);
  };
  window.currentTheme = load;
  window.addEventListener("storage", (e) => {
    if (e.key === "theme") apply(load());
  });

  document.addEventListener("DOMContentLoaded", () => {
    statusLine(); // (reserved from the start)
    // The installed version (Settings and Help have the place for it), so that a user can tell which one they have.
    const versionEl = document.getElementById("app-version");
    if (versionEl && typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest && typeof i18nReady !== "undefined") {
      i18nReady.then(() => (versionEl.textContent = tr("app.version", { version: chrome.runtime.getManifest().version })));
    }
    // The page you are on, in the header.
    const here = (document.body.dataset.page || "") + ".html"; // (each page says which it is)
    for (const a of document.querySelectorAll(".header-actions a[href]")) {
      if (a.getAttribute("href") === here) {
        a.classList.add("current");
        a.setAttribute("aria-current", "page");
      }
    }
    appWindow();
    // "Handle PDF links" (the same switch on every page; stored as captureEnabled).
    const toggle = document.getElementById("capture-toggle");
    if (!toggle || typeof chrome === "undefined" || !chrome.storage) return;
    chrome.storage.local.get("captureEnabled").then(({ captureEnabled }) => (toggle.checked = captureEnabled !== false));
    toggle.addEventListener("change", () => chrome.storage.local.set({ captureEnabled: toggle.checked }));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.captureEnabled) toggle.checked = changes.captureEnabled.newValue !== false;
    });
  });
})();

// ---- Papurr.app's window: its size and place are remembered (history 146) ----
// Papurr.app opens the library with ?app=1; that is remembered for the window (sessionStorage lives as long as its tab), so that
// the other pages know too. The page tells the background script which window it is (which records the size and place when the
// window is moved or resized, nothing in between) and puts the window where it was, if that fits the screen now.
function appWindow() {
  try {
    if (new URLSearchParams(location.search).get("app") === "1") sessionStorage.setItem("papurrApp", "1");
    if (sessionStorage.getItem("papurrApp") !== "1" || typeof chrome === "undefined" || !chrome.windows || !chrome.runtime || !chrome.runtime.sendMessage) return;
  } catch (e) {
    return;
  }
  chrome.runtime.sendMessage({ type: "app-window" }).catch(() => {});
  if (sessionStorage.getItem("papurrAppPlaced") === "1") return; // (once for this window: the pages after it find it where it is)
  sessionStorage.setItem("papurrAppPlaced", "1");
  chrome.storage.local.get("appWindowBounds").then(async ({ appWindowBounds: b }) => {
    const ok = b && [b.left, b.top, b.width, b.height].every(Number.isFinite) && b.width >= 400 && b.height >= 300 &&
      b.left >= (screen.availLeft || 0) - 40 && b.top >= (screen.availTop || 0) - 40 &&
      b.left + b.width <= (screen.availLeft || 0) + screen.availWidth + 40 && b.top + b.height <= (screen.availTop || 0) + screen.availHeight + 40; // (the screen may be another one now)
    if (!ok) return;
    const here = await chrome.windows.getCurrent();
    await chrome.windows.update(here.id, { left: b.left, top: b.top, width: b.width, height: b.height });
  }).catch(() => {});
}

// ---- Work done quietly by the background script (a PDF link snatched: no tab of Papurr's own, history 149) ----
// Its messages appear in the status line like any other work; a page opened meanwhile simply does not show it.
document.addEventListener("DOMContentLoaded", () => {
  if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.onMessage) return;
  const jobs = new Map(); // job id -> the token of the status line
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== "quiet-status" || typeof startBusy !== "function") return;
    const old = jobs.get(message.id);
    if (old) clearTimeout(old.stale);
    if (!message.on) {
      if (old) endBusy(old);
      jobs.delete(message.id);
      return;
    }
    const token = startBusy(String(message.text || ""));
    if (old) {
      token.since = old.since; // (the seconds go on counting)
      endBusy(old);
    }
    // (a worker that was stopped says nothing more: after a long silence the line is cleared, not left saying "working")
    token.stale = setTimeout(() => {
      endBusy(token);
      jobs.delete(message.id);
    }, typeof waitMs === "function" ? waitMs("quietstale", 300000) : 300000);
    jobs.set(message.id, token);
  });
});

// A link to open.html inside Papurr (open a paper, "Get", "Add to library and open"): the background script is asked first. With the
// external PDF app and a folder it can use without asking, it does the work and no tab opens (a tab would come to the front and
// leave the Papurr.app window behind it). Otherwise it answers "not done" and the link goes on exactly as it would have: the tab
// opens as the link says. Saving only (save=1) and modified clicks are left alone.
document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const a = event.target && event.target.closest ? event.target.closest("a[href]") : null;
  if (!a || typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) return;
  let u;
  try {
    u = new URL(a.getAttribute("href"), location.href);
  } catch (e) {
    return;
  }
  if (u.origin !== location.origin || !u.pathname.endsWith("/open.html") || u.searchParams.get("save") === "1") return;
  event.preventDefault();
  const goOn = () => { // (as the link would have gone: its tab, or this one; not a second click, which the page's own handlers would meet again)
    if (a.target && a.target !== "_self") window.open(u.href, a.target, "noopener");
    else location.assign(u.href);
  };
  try {
    chrome.runtime.sendMessage({ type: "open-link", query: u.search }).then((answer) => { if (!(answer && answer.ok)) goOn(); }, goOn);
  } catch (e) {
    goOn(); // (e.g. the extension was reloaded: this page is old)
  }
}, true);

// ---- Problems ----
// The last few errors are kept on this computer for "Copy diagnostic information" in Settings (diagnostics.js removes
// paths, paper numbers and addresses before anything is copied; nothing is ever sent).
function logProblem(where, error) {
  try {
    if (typeof chrome === "undefined" || !chrome.storage) return;
    const entry = { at: new Date().toISOString(), where, name: String((error && error.name) || "Error"), message: String((error && error.message) || error).slice(0, 300) };
    chrome.storage.local.get("problemLog").then(({ problemLog }) => chrome.storage.local.set({ problemLog: [...(Array.isArray(problemLog) ? problemLog : []), entry].slice(-10) })).catch(() => {});
  } catch (e) {}
}
if (typeof window !== "undefined" && window.addEventListener) {
  const page = () => (location.pathname.split("/").pop() || "page").replace(/\.html$/, "");
  window.addEventListener("error", (e) => e.error && logProblem(page(), e.error));
  window.addEventListener("unhandledrejection", (e) => logProblem(page(), e.reason));
}

// A StalledError, shown with the way out: the Settings page, where the folder can be chosen again.
function showStalled(el, error) {
  el.textContent = error.message + " ";
  const link = document.createElement("a");
  link.href = "options.html";
  link.textContent = tr("folder.stalled.link");
  el.append(link);
}

// The status line under the header (created once; null on a page without a header).
function statusLine() {
  let line = document.querySelector(".status-line");
  const header = document.querySelector("body > header, #top > header");
  if (!line && header) {
    line = document.createElement("div");
    line.className = "status-line busy-label";
    line.setAttribute("role", "status");
    header.after(line);
  }
  return line;
}

// ---- "Working" indicator ----
// startBusy(label) returns a token; endBusy(token) ends it. withBusy(label, fn) does both around an async function.
// Several activities can overlap; the newest label is shown. Nothing is shown for the first 250 ms, so quick actions do not flicker.
(function () {
  const active = [];
  let timer = null;

  function update() {
    const on = active.length > 0;
    document.body.classList.toggle("busy", on);
    const label = statusLine();
    if (!label) return;
    const top = on ? active[active.length - 1] : null;
    label.textContent = top ? top.label : "";
    label.title = label.textContent;
    if (top) label.append(elapsedSpan(top.since, 3)); // ("(12 s)": the only place that says how long it has been running)
  }

  window.startBusy = function (label) {
    const token = { label: label || tr("busy.working"), since: Date.now() };
    active.push(token);
    if (active.length === 1) timer = setTimeout(update, 250);
    else update();
    return token;
  };

  window.endBusy = function (token) {
    const i = active.indexOf(token);
    if (i >= 0) active.splice(i, 1);
    if (!active.length) clearTimeout(timer);
    update();
  };

  // " (12 s)" after "Asking the AI...": a text that counts the seconds since `since` (ms) while it is on the page
  // (empty for the first `quietSeconds`, so that quick actions show no number).
  let ticker = null;
  const tick = (el) => {
    const s = Math.max(0, Math.floor((Date.now() - Number(el.dataset.since)) / 1000));
    el.textContent = s < Number(el.dataset.quiet || 0) ? "" : tr("busy.elapsed", { s });
  };
  window.elapsedSpan = function (since, quietSeconds) {
    const el = document.createElement("span");
    el.className = "elapsed";
    el.dataset.since = String(since);
    el.dataset.quiet = String(quietSeconds || 0);
    tick(el);
    if (!ticker) {
      ticker = setInterval(() => {
        const all = document.querySelectorAll(".elapsed[data-since]");
        all.forEach(tick);
        if (!all.length) ticker = clearInterval(ticker) || null; // nothing waits any more
      }, 1000);
    }
    return el;
  };

  window.withBusy = async function (label, fn) {
    const token = startBusy(label);
    try {
      return await fn();
    } finally {
      endBusy(token);
    }
  };
})();

// A table of contents in the room left of the page (Settings and Help; shown when the window is wide enough, style.css).
// `sections`: the page's <section>s, each with an <h3>. It follows sections that are shown or hidden later.
window.pageToc = function (sections) {
  const old = document.querySelector(".page-toc");
  if (old) old.remove();
  const nav = document.createElement("nav");
  nav.className = "page-toc";
  if (typeof tr === "function") nav.setAttribute("aria-label", tr("help.toc"));
  const items = sections.map((section, i) => {
    if (!section.id) section.id = "section-" + (i + 1);
    const title = section.querySelector("h3").cloneNode(true);
    for (const extra of title.querySelectorAll("a")) extra.remove(); // (the "?" beside a Settings heading)
    const link = document.createElement("a");
    link.href = "#" + section.id;
    link.textContent = title.textContent.trim();
    link.hidden = section.hidden;
    nav.append(link);
    new MutationObserver(() => (link.hidden = section.hidden)).observe(section, { attributes: true, attributeFilter: ["hidden"] });
    return { section, link };
  });
  document.body.append(nav);
  // the section being read: the last one whose heading has reached the upper part of the window
  const mark = () => {
    const shown = items.filter((x) => !x.section.hidden);
    const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2 && window.scrollY > 0;
    const here = atEnd ? shown[shown.length - 1] : shown.filter((x) => x.section.getBoundingClientRect().top <= 120).pop() || shown[0];
    for (const x of items) x.link.classList.toggle("on", x === here);
  };
  window.addEventListener("scroll", mark, { passive: true });
  mark();
};
