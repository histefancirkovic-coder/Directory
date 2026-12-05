// Opens the full-screen inbox and hands it the GitHub token (sessionStorage of that tab only).
const FULL_URL = 'https://stefancirkovic.com/directory#inbox';
const waiting = new Map(); // tabId -> token

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m && m.type === 'openInbox') {
    chrome.tabs.create({ url: FULL_URL }).then(tab => { waiting.set(tab.id, m.token); setTimeout(() => waiting.delete(tab.id), 5 * 60 * 1000); });
    reply({ ok: true });
  }
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== 'complete' || !waiting.has(tabId)) return;
  const token = waiting.get(tabId);
  chrome.scripting.executeScript({
    target: { tabId }, args: [token],
    func: t => { sessionStorage.setItem('scdToken', t); window.dispatchEvent(new Event('scd-token')); }
  }).catch(() => {});
});
chrome.tabs.onRemoved.addListener(id => waiting.delete(id));
