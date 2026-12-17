import { api, analyzeTab } from './inject.js';

// Use the tab supplied by Firefox; tolerate a missing tab argument.
api.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'analyze-page') return;
  let tabId = tab?.id;
  try {
    if (!Number.isInteger(tabId)) {
      const [active] = await api.tabs.query({ active: true, currentWindow: true });
      tabId = active?.id;
    }
    if (!Number.isInteger(tabId)) throw new Error('No active tab');
    // Make command failures discoverable in the toolbar, not just the console.
    await api.action.setTitle({ tabId, title: api.i18n.getMessage('statusAnalyzing') }).catch(() => {});
    await analyzeTab(tabId);
    await api.action.setTitle({ tabId, title: api.i18n.getMessage('extShortName') }).catch(() => {});
  } catch (e) {
    console.warn('Natasha shortcut failed:', e);
    if (Number.isInteger(tabId)) {
      const message = api.i18n.getMessage('errGeneric', [String(e?.message ?? e)]);
      await Promise.allSettled([
        api.action.setBadgeBackgroundColor({ tabId, color: '#c62828' }),
        api.action.setBadgeText({ tabId, text: '!' }),
        api.action.setTitle({ tabId, title: message })
      ]);
    }
  }
});

// Badge : nombre d'entités trouvées dans l'onglet
api.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'nerx-count' && sender.tab) {
    const n = msg.count || 0;
    api.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: '#3a2bd9' });
    api.action.setBadgeText({ tabId: sender.tab.id, text: n ? (n > 999 ? '999+' : String(n)) : '' });
  }
});


// Native Messaging stays local; reuse a single process so the Natasha model
// is loaded only once across batches and subsequent analyses.
const HOST = 'ner_surligneur_natasha';
let nativePort = null;
let nextId = 0;
const pending = new Map();
const t = (key, subs) => api.i18n.getMessage(key, subs) || key;

function failPending(message) {
  for (const item of pending.values()) {
    clearTimeout(item.timer);
    item.resolve({ ok: false, error: message });
  }
  pending.clear();
}
function connectHost() {
  if (nativePort) return nativePort;
  const port = api.runtime.connectNative(HOST);
  nativePort = port;
  port.onMessage.addListener((message) => {
    const item = pending.get(message?.id);
    if (!item) return;
    pending.delete(message.id);
    clearTimeout(item.timer);
    item.resolve(message.ok
      ? { ok: true, spans: message.spans }
      : { ok: false, error: t('errNativeDetails', [String(message.error || 'Unknown error')]) });
  });
  port.onDisconnect.addListener(() => {
    if (nativePort !== port) return;
    nativePort = null;
    failPending(t('errNative'));
  });
  return port;
}
function analyzeNative(blocks) {
  return new Promise((resolve) => {
    const id = ++nextId;
    try {
      const port = connectHost();
      const timer = setTimeout(() => {
        if (nativePort === port) {
          nativePort = null;
          failPending(t('errNativeTimeout'));
          port.disconnect();
        }
      }, 120000);
      pending.set(id, { resolve, timer });
      port.postMessage({ id, blocks });
    } catch (e) {
      const item = pending.get(id);
      if (item) clearTimeout(item.timer);
      pending.delete(id);
      resolve({ ok: false, error: t('errNative') });
    }
  });
}
api.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'natasha-analyze') return undefined;
  const blocks = message.blocks;
  if (!sender.tab || !Array.isArray(blocks) || blocks.length > 64 ||
      blocks.some((text) => typeof text !== 'string' || text.length > 8000) ||
      blocks.reduce((sum, text) => sum + text.length, 0) > 16000) {
    return Promise.resolve({ ok: false, error: t('errNativeRequest') });
  }
  return analyzeNative(blocks);
});
