const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/ner-engine.js'), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
function engine(sendMessage) {
  const context = { browser: { runtime: { sendMessage } } };
  vm.runInNewContext(source, context);
  return context.NERX;
}

test('maps PER, ORG and LOC and preserves Unicode UTF-16 offsets', async () => {
  const article = '😀 Иван Петров посетил Алматы и ТАСС.';
  const expected = [['Иван Петров', 'PER'], ['Алматы', 'LOC'], ['ТАСС', 'ORG']];
  const e = engine(async ({ blocks }) => ({
    ok: true, spans: blocks.map((text) => expected.map(([value, type]) => {
      const s = text.indexOf(value);
      return { s, e: s + value.length, type };
    }))
  }));
  const result = plain(await e.analyze([{ text: article }]));
  assert.deepEqual(result.map(x => x.type), ['person', 'place', 'org']);
  assert.deepEqual(result.map(x => article.slice(x.s, x.e)), expected.map(x => x[0]));
});

test('batches very long blocks without dropping text or surrogate pairs', () => {
  const e = engine(() => {});
  const text = 'а'.repeat(7999) + '😀' + 'б'.repeat(24000);
  const batches = [...e.batches([{ text }])];
  const parts = batches.flat();
  assert.equal(parts.map(p => p.text).join(''), text);
  for (const batch of batches) {
    assert.ok(batch.length <= 64);
    assert.ok(batch.reduce((sum, p) => sum + p.text.length, 0) <= 16000);
    for (const p of batch) {
      assert.ok(p.text.length <= 8000);
      assert.ok(!/[\uD800-\uDBFF]$/u.test(p.text));
      assert.equal(text.slice(p.offset, p.offset + p.text.length), p.text);
    }
  }
});

test('reports native host error rather than falling back to heuristics', async () => {
  const e = engine(async () => ({ ok: false, error: 'Natasha is unavailable' }));
  await assert.rejects(e.analyze([{ text: 'Москва' }]), /Natasha is unavailable/);
});

test('rejects invalid offsets', async () => {
  const e = engine(async () => ({ ok: true, spans: [[{ s: 0, e: 99, type: 'LOC' }]] }));
  await assert.rejects(e.analyze([{ text: 'Москва' }]), /Invalid Natasha entity offsets/);
});

test('cancelled jobs stop before making another native request', async () => {
  let calls = 0;
  const e = engine(async () => { calls++; return { ok: true, spans: [[]] }; });
  const result = await e.analyze([{ text: 'Москва' }], () => false);
  assert.equal(result.length, 0);
  assert.equal(calls, 0);
});
