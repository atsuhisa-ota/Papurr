window.permRequests = []; window.permDeny = false;
window.permAsked = []; window.notifyLevel = "granted"; window.notifyGranted = new Set();
chrome.permissions = { request: async ({ origins = [], permissions = [] }) => { permRequests.push(...origins); permAsked.push(...permissions); if (permDeny) return false; permissions.forEach((p) => notifyGranted.add(p)); return true; }, contains: async ({ permissions = [] }) => permissions.every((p) => notifyGranted.has(p)), remove: async () => true };
chrome.notifications = { getPermissionLevel: async () => notifyLevel };
window.chosen = new URLSearchParams(location.search).has("stall"); // (the stalled-folder test starts with a folder chosen)
if (new URLSearchParams(location.search).get("app") === "1") chrome.storage.local.set({ appWindowBounds: { left: new URLSearchParams(location.search).has("far") ? 90000 : 0, top: 0, width: 500, height: 400 } }); // (Papurr.app's window: see theme.js)
window.loadDir = async () => (window.chosen ? fakeDir : null);
const _save = window.saveDir; window.saveDir = async (h) => { window.chosen = true; };
