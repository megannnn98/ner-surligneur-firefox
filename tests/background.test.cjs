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
function setup() {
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
  const api = { runtime, commands: { onCommand: event() }, i18n: { getMessage: key => key } };
  vm.runInNewContext(source, { api, setTimeout, clearTimeout, console });
  const request = (blocks, sender = { tab: { id: 1 } }) =>
    runtime.onMessage.emit({ type: 'natasha-analyze', blocks }, sender).find(Boolean);
  return { request, sent, get connections() { return connections; }, get port() { return port; } };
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
