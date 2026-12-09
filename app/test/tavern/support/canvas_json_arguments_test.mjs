import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const input = JSON.parse(readFileSync(process.env.DSH_CANVAS_JSON_ARGUMENTS, 'utf8'));
const { html, values } = input;
const tag = '<script nonce="n0nce">';
const start = html.lastIndexOf(tag), end = html.lastIndexOf('</script></body>');
assert.ok(start >= 0 && end > start, 'the complete generated canvas is supplied');
const script = html.slice(start + tag.length, end);
const copy = value => JSON.parse(JSON.stringify(value));
const option = { type: 'chat' };
const expected = values.snapshot.result.variables[0].value;

async function canvas(snapshot = 'emptySnapshot', response = 'write') {
  const sent = [], chat = { children: [], addEventListener() {}, querySelectorAll: () => [] };
  const w = {
    setTimeout, clearTimeout, customElements: { get: () => true }, IntersectionObserver: class {},
    document: { getElementById: () => chat, querySelectorAll: () => [] }, addEventListener() {},
    DshTavern: { postMessage(raw) {
      const packet = JSON.parse(raw); sent.push(packet);
      if (packet.type !== 'call') return;
      const name = packet.method === 'snapshot' ? snapshot : response;
      if (packet.method !== 'snapshot') assert.equal(packet.method, 'replaceVariables');
      assert.equal(packet.id, values[name].id, 'the encoded reply belongs to this actual request');
      // These argument expressions come from tavernCanvasScriptValue in the
      // Dart wrapper; the formal Node test does not reimplement that encoder.
      const command = 'window.dsh&&dsh.answer(' + input.arguments[name] + ')';
      queueMicrotask(() => vm.runInContext(command, w));
    } },
  };
  w.window = w; vm.createContext(w); vm.runInContext(script, w);
  await w.dsh.scripts.ready();
  return { w, sent, read: () => copy(w.getVariables(option)) };
}

test('the ready snapshot preserves ordinary JSON fields and their order', async () => {
  const page = await canvas('snapshot');
  assert.deepEqual(page.read(), expected);
  assert.deepEqual(Object.keys(page.w.getVariables(option)), Object.keys(expected));
  assert.deepEqual(Object.keys(page.w.getVariables(option).row), Object.keys(expected.row));
  assert.equal(page.sent.filter(packet => packet.method === 'snapshot').length, 1);
});

test('a successful write reply keeps the outgoing and optimistic value intact', async () => {
  const page = await canvas();
  const pending = page.w.replaceVariables(copy(expected), option);
  assert.deepEqual(page.sent.at(-1).params.value, expected);
  assert.deepEqual(page.read(), expected);
  assert.deepEqual(copy(await pending), expected);
  assert.deepEqual(page.read(), expected);
  assert.equal(page.sent.filter(packet => packet.method === 'replaceVariables').length, 1);
});

test('cache delivery preserves the JSON fields without requesting another snapshot', async () => {
  const page = await canvas();
  const call = 'dsh.scripts.deliver(' + input.arguments.cache + ')';
  if (typeof page.w.dsh.page === 'number') {
    // The current main helper keeps this page check and its boolean result.
    assert.equal(vm.runInContext('!!window.dsh&&dsh.page===' + (page.w.dsh.page + 1) + '&&(' + call + ',true)', page.w), false);
    assert.deepEqual(page.read(), {});
    assert.equal(vm.runInContext('!!window.dsh&&dsh.page===' + page.w.dsh.page + '&&(' + call + ',true)', page.w), true);
  } else {
    vm.runInContext('window.dsh&&' + call, page.w);
  }
  assert.deepEqual(page.read(), expected);
  assert.equal(page.sent.filter(packet => packet.method === 'snapshot').length, 1);
});

test('ordinary strings arrays and error replies retain their values', async () => {
  for (const name of ['emptySnapshot', 'control', 'error']) {
    let parses = 0;
    const json = { parse(text) { parses++; return JSON.parse(text); } };
    // Count only evaluation of the native argument expression, not any
    // JSON copies performed inside the page's consumers or this test.
    const value = vm.runInNewContext('(' + input.arguments[name] + ')', { JSON: json });
    assert.deepEqual(copy(value), values[name]);
    assert.equal(parses, 0, name + ' retains its ordinary JSON expression');
  }
  const page = await canvas('emptySnapshot', 'error');
  assert.deepEqual(copy(vm.runInContext(input.arguments.control, page.w)), values.control);
  const rejected = page.w.dsh.call('replaceVariables', {
    target: { scope: 'chat' }, value: {}, expectedVersion: 'stale',
  });
  await assert.rejects(rejected, error => {
    assert.equal(error.message, values.error.error.message);
    assert.equal(error.code, values.error.error.code);
    assert.equal(error.fieldPath, values.error.error.fieldPath);
    assert.equal(error.committed, false);
    return true;
  });
  assert.deepEqual(page.read(), {});
});
