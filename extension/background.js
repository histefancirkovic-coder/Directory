// Opens the full-screen inbox on stefancirkovic.com/directory.
// Once the directory page (not the password page) has loaded, it switches the page to #inbox and the page loads the newest inbox code. The token goes to that tab's sessionStorage only.
const FULL_URL = 'https://stefancirkovic.com/directory';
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
    // the page loads the newest inbox code from the repo on #inbox (directory.js), so inbox fixes never need an extension update
    await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: () => {
      if (window.__scdInbox) { window.__scdInbox.open(); return; }
      if (location.hash === '#inbox') window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#inbox';
    } });
  } catch (e) {}
});
chrome.tabs.onRemoved.addListener(id => waiting.delete(id));
