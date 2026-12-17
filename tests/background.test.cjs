const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../background.js'), 'utf8')
  .replace(/^import .+;\n/, '');
function event() {
  const listeners = [];
  return {
    addListener(fn) { listeners.push(fn); },
    emit(...args) { return listeners.map(fn => fn(...args)); }
  };
}
function setup({ failAnalysis = false } = {}) {
  let connections = 0, port, sent = [];
  const runtime = {
    onMessage: event(),
    connectNative(name) {
      assert.equal(name, 'ner_surligneur_natasha');
      connections++;
      port = {
        onMessage: event(), onDisconnect: event(),
        postMessage(msg) { sent.push(msg); },
        disconnect() { this.onDisconnect.emit(); }
      };
      return port;
    }
  };
  const analyzed = [], badges = [];
  const api = {
    runtime, commands: { onCommand: event() }, i18n: { getMessage: key => key },
    tabs: { query: async () => [{ id: 42 }] },
    action: {
      setTitle: async () => {},
      setBadgeText: async (value) => badges.push(value),
      setBadgeBackgroundColor: async () => {}
    }
  };
  const analyzeTab = async (id) => {
    analyzed.push(id);
    if (failAnalysis) throw new Error('Injection failed');
  };
  vm.runInNewContext(source, { api, analyzeTab, setTimeout, clearTimeout, console: { warn() {} } });
  const request = (blocks, sender = { tab: { id: 1 } }) =>
    runtime.onMessage.emit({ type: 'natasha-analyze', blocks }, sender).find(Boolean);
  return { request, sent, analyzed, badges,
    command: (name, tab) => api.commands.onCommand.emit(name, tab)[0],
    get connections() { return connections; }, get port() { return port; } };
}

test('reuses native host and routes concurrent requests by ID', async () => {
  const ctx = setup();
  const a = ctx.request(['Москва']);
  const b = ctx.request(['Алматы']);
  assert.equal(ctx.connections, 1);
  const [first, second] = ctx.sent;
  ctx.port.onMessage.emit({ id: second.id, ok: true, spans: [['second']] });
  ctx.port.onMessage.emit({ id: first.id, ok: true, spans: [['first']] });
  assert.equal((await a).spans[0][0], 'first');
  assert.equal((await b).spans[0][0], 'second');
});

test('disconnect rejects pending analysis and next request reconnects', async () => {
  const ctx = setup();
  const a = ctx.request(['Москва']);
  ctx.port.disconnect();
  assert.equal((await a).ok, false);
  const b = ctx.request(['Алматы']);
  assert.equal(ctx.connections, 2);
  ctx.port.onMessage.emit({ id: ctx.sent[1].id, ok: true, spans: [[]] });
  assert.equal((await b).ok, true);
});

test('rejects malformed and out-of-limit native requests', async () => {
  const ctx = setup();
  assert.equal((await ctx.request(['а'.repeat(8001)])).ok, false);
  assert.equal((await ctx.request(['Москва'], {})).ok, false);
  assert.equal((await ctx.request([false])).ok, false);
  assert.equal(ctx.connections, 0);
});

test('shortcut uses the provided tab', async () => {
  const ctx = setup();
  await ctx.command('analyze-page', { id: 7 });
  assert.deepEqual(ctx.analyzed, [7]);
});

test('shortcut falls back to the active tab when Firefox supplies no tab', async () => {
  const ctx = setup();
  await ctx.command('analyze-page');
  assert.deepEqual(ctx.analyzed, [42]);
});

test('unknown shortcut does not analyze', async () => {
  const ctx = setup();
  await ctx.command('unknown', { id: 7 });
  assert.equal(ctx.analyzed.length, 0);
});

test('shortcut displays error badge on analysis failure', async () => {
  const ctx = setup({ failAnalysis: true });
  await ctx.command('analyze-page', { id: 7 });
  assert.equal(ctx.badges[0].tabId, 7);
  assert.equal(ctx.badges[0].text, '!');
});
