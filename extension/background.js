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
      // Restricted page (about:, addons.mozilla.org, PDF viewer, …)
      console.warn('ProperSearch: não foi possível abrir nesta página', err);
    }
  }
}

async function activeTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab;
}

api.browserAction.onClicked.addListener((tab) => send(tab, { type: 'ps-toggle' }));

// The toggle shortcut is bound to _execute_browser_action, so it goes through
// browserAction.onClicked above, which reliably grants activeTab (a custom command
// may not, and then the script cannot be injected).
api.commands.onCommand.addListener(async (cmd) => {
  const tab = await activeTab();
  if (cmd === 'pick-item') send(tab, { type: 'ps-pick', kind: 'item' });
});

api.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'ps-badge' && sender.tab) {
    api.browserAction.setBadgeText({ tabId: sender.tab.id, text: msg.text || '' });
    api.browserAction.setBadgeBackgroundColor({ tabId: sender.tab.id, color: '#e8590c' });
  }
});
