'use strict';
const api = globalThis.browser || globalThis.chrome;

async function inject(tabId) {
  await api.tabs.executeScript(tabId, { file: '/matcher.js' });
  await api.tabs.executeScript(tabId, { file: '/content.js' });
}

async function send(tab, msg) {
  if (!tab || tab.id == null) return;
  try {
    return await api.tabs.sendMessage(tab.id, msg);
  } catch (e) {
    try {
      await inject(tab.id);
      return await api.tabs.sendMessage(tab.id, msg);
    } catch (err) {
      // Restricted page (about:, addons.mozilla.org, PDF viewer, …) or no host permission
      console.warn('ProperSearch: não foi possível abrir nesta página', err);
    }
  }
}

async function activeTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab;
}

const hostOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
};

// ───────────── Host permissions (needed to re-inject after the page changes) ─────────────
// activeTab is revoked when the tab navigates, so keeping the filter across pages needs a
// host permission: built-in sites have it in the manifest, learned sites ask for it once.
let allowed = [];      // origin patterns we hold
let learnedHosts = new Set();

async function refreshPermissions() {
  try { allowed = (await api.permissions.getAll()).origins || []; } catch (e) { allowed = []; }
}
async function refreshLearned() {
  try { learnedHosts = new Set(Object.keys((await api.storage.local.get('sites')).sites || {})); } catch (e) {}
}
refreshPermissions();
refreshLearned();
api.permissions.onAdded && api.permissions.onAdded.addListener(refreshPermissions);
api.permissions.onRemoved && api.permissions.onRemoved.addListener(refreshPermissions);
api.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.sites) refreshLearned(); });

function hostAllowed(host) {
  return allowed.some((p) => {
    if (p === '<all_urls>') return true;
    const m = p.match(/^[^:]+:\/\/([^/]+)\//);
    if (!m) return false;
    const h = m[1];
    if (h === '*') return true;
    if (h.startsWith('*.')) { const base = h.slice(2); return host === base || host.endsWith('.' + base); }
    return host === h || host === h.replace(/^www\./, '');
  });
}

api.browserAction.onClicked.addListener((tab) => {
  const host = hostOf(tab.url);
  // Must be called synchronously inside the click handler (user gesture).
  if (host && learnedHosts.has(host) && !hostAllowed(host)) {
    api.permissions.request({ origins: [`*://*.${host}/*`] }).catch(() => {});
  }
  send(tab, { type: 'ps-toggle' });
});

// The toggle shortcut is bound to _execute_browser_action, so it goes through
// browserAction.onClicked above, which reliably grants activeTab (a custom command
// may not, and then the script cannot be injected).
api.commands.onCommand.addListener(async (cmd) => {
  const tab = await activeTab();
  if (cmd === 'pick-item') send(tab, { type: 'ps-pick', kind: 'item' });
});

// ───────────── Keep the filter/panel across page changes ─────────────
const tabState = new Map(); // tabId -> { host }
const loaderTabs = new Set();

api.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete' || loaderTabs.has(tabId)) return;
  const st = tabState.get(tabId);
  if (!st || hostOf(tab.url) !== st.host) return;
  // The content script decides (from sessionStorage) whether this page should be restored.
  send(tab, { type: 'ps-restore' });
});
api.tabs.onRemoved.addListener((tabId) => { tabState.delete(tabId); loaderTabs.delete(tabId); });

// ───────────── Load a results page in a background tab ─────────────
// Last resort for sites that refuse fetch()/iframes (e.g. Mercado Livre sends the request to an
// account-verification page): a real navigation behaves exactly like the user opening the page.
function waitComplete(tabId, ms) {
  return new Promise((resolve, reject) => {
    const done = (fn, v) => { clearTimeout(t); api.tabs.onUpdated.removeListener(onUpd); fn(v); };
    const onUpd = (id, info, tab) => { if (id === tabId && info.status === 'complete' && tab.url && tab.url !== 'about:blank') done(resolve, tab); };
    const t = setTimeout(() => done(reject, new Error('tempo esgotado ao carregar página')), ms);
    api.tabs.onUpdated.addListener(onUpd);
    api.tabs.get(tabId).then((tab) => { if (tab.status === 'complete' && tab.url && tab.url !== 'about:blank') done(resolve, tab); }, () => {});
  });
}

// Runs inside the loader tab: scroll so lazy cards render, then hand back the HTML.
function extractPage(itemSel) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const count = () => { try { return document.querySelectorAll(itemSel).length; } catch (e) { return 0; } };
  return (async () => {
    let last = -1, stable = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < 20000) {
      const n = count();
      const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 5;
      if (n === last && atBottom && (n > 0 || Date.now() - t0 > 6000)) { if (++stable >= 3) break; } else stable = 0;
      last = n;
      window.scrollBy(0, Math.max(400, window.innerHeight * 0.9));
      await sleep(300);
    }
    return { html: document.documentElement.outerHTML, url: location.href };
  })();
}

async function loadInTab(url, itemSel, opener) {
  const props = { url, active: false };
  if (opener) { props.openerTabId = opener.id; props.index = opener.index + 1; props.windowId = opener.windowId; }
  const tab = await api.tabs.create(props);
  loaderTabs.add(tab.id);
  try {
    try { await api.tabs.update(tab.id, { muted: true }); } catch (e) {}
    await waitComplete(tab.id, 30000);
    const [res] = await api.tabs.executeScript(tab.id, { code: `(${extractPage.toString()})(${JSON.stringify(itemSel)})` });
    return res;
  } finally {
    loaderTabs.delete(tab.id);
    api.tabs.remove(tab.id).catch(() => {});
  }
}

api.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  if (msg.type === 'ps-badge' && sender.tab) {
    api.browserAction.setBadgeText({ tabId: sender.tab.id, text: msg.text || '' });
    api.browserAction.setBadgeBackgroundColor({ tabId: sender.tab.id, color: '#e8590c' });
    return;
  }
  if (msg.type === 'ps-state' && sender.tab) {
    if (msg.active || msg.panelOpen) tabState.set(sender.tab.id, { host: msg.host });
    else tabState.delete(sender.tab.id);
    return;
  }
  if (msg.type === 'ps-load-tab') {
    return loadInTab(msg.url, msg.item, sender.tab).then(
      (r) => r || { error: 'página vazia' },
      (e) => ({ error: /permission|missing host/i.test(String(e)) ? 'sem permissão para este site' : String(e && e.message || e) }),
    );
  }
});
