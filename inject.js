// API des extensions : `browser` (Firefox, promesses) ou `chrome`.
export const api = globalThis.browser ?? globalThis.chrome;

// Injection du moteur et du script de contenu dans l'onglet, puis lancement de l'analyse.
export const DEFAULTS = {
  types: { person: true, org: true, place: true },
  sep: ',',
  showBoxes: true
};

// Firefox can resolve executeScript() with frame-level errors rather than reject.
async function execute(details) {
  const results = await api.scripting.executeScript(details);
  if (!results.length) throw new Error('No script injection result');
  const frame = results[0];
  if (Object.prototype.hasOwnProperty.call(frame, 'error')) {
    throw new Error(String(frame.error?.message ?? frame.error ?? 'Script injection failed'));
  }
  return results;
}

async function ensureLoaded(tabId) {
  const [{ result: loaded }] = await execute({
    target: { tabId }, func: () => !!window.__NERX__
  });
  if (!loaded) {
    await api.scripting.insertCSS({ target: { tabId }, files: ['src/content.css'] });
    await execute({
      target: { tabId }, files: ['src/ner-engine.js', 'src/content.js']
    });
  }
}

export async function analyzeTab(tabId) {
  await ensureLoaded(tabId);
  const [{ result }] = await execute({
    target: { tabId }, func: () => window.__NERX__.run()
  });
  if (!result || typeof result.entities !== 'number') {
    throw new Error('No analysis result returned from the page');
  }
  return result;
}

export async function clearTab(tabId) {
  await execute({
    target: { tabId }, func: () => { if (window.__NERX__) window.__NERX__.clear(); }
  });
}

export async function exportTab(tabId, onlySelected) {
  const [{ result }] = await execute({
    target: { tabId },
    func: (sel) => { if (!window.__NERX__ || !window.__NERX__.isActive()) return false; window.__NERX__.exportCSV(sel); return true; },
    args: [onlySelected]
  });
  return result;
}
