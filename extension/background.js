// Opens the full-screen inbox on stefancirkovic.com/directory.
// The inbox code ships inside the extension and is injected once the directory page (not the password page) has loaded,
// so it never depends on the site's cached scripts. The token goes to that tab's sessionStorage only.
const FULL_URL = 'https://stefancirkovic.com/directory#inbox';
const waiting = new Map(); // tabId -> token

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m && m.type === 'openInbox') {
    chrome.tabs.create({ url: FULL_URL }).then(tab => { waiting.set(tab.id, m.token); setTimeout(() => waiting.delete(tab.id), 10 * 60 * 1000); });
    reply({ ok: true });
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete' || !waiting.has(tabId)) return;
  const token = waiting.get(tabId);
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId }, args: [token],
      func: t => { sessionStorage.setItem('scdToken', t); return !!document.getElementById('sc-directory'); }
    });
    if (!r || !r.result) return; // still on the password page — wait for the next load
    waiting.delete(tabId);
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['inbox.css'] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['inbox.js'] });
  } catch (e) {}
});
chrome.tabs.onRemoved.addListener(id => waiting.delete(id));
