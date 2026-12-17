const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../inject.js'), 'utf8')
  .replace(/\bexport /g, '');

function setup(results) {
  const calls = [];
  const browser = { scripting: {
    executeScript: async (details) => { calls.push(details); return results.shift(); },
    insertCSS: async () => {}
  }};
  const context = { browser };
  vm.runInNewContext(source, context);
  return { analyzeTab: context.analyzeTab, calls };
}

test('forwards a Firefox frame-level injection error', async () => {
  const ctx = setup([[{ error: { message: 'Restricted page' } }]]);
  await assert.rejects(ctx.analyzeTab(1), /Restricted page/);
});

test('requires a valid analysis result', async () => {
  const ctx = setup([[{ result: true }], [{ result: undefined }]]);
  await assert.rejects(ctx.analyzeTab(1), /No analysis result/);
});

test('returns the analysis result of a successful command', async () => {
  const ctx = setup([[{ result: true }], [{ result: { entities: 2, occurrences: 4 } }]]);
  assert.equal((await ctx.analyzeTab(1)).entities, 2);
});
