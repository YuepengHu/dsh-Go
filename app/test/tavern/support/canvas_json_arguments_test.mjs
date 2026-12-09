import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const input = JSON.parse(readFileSync(process.env.DSH_CANVAS_JSON_ARGUMENTS, 'utf8'));
const {html, values, commands} = input;
const tag = '<script nonce="n0nce">';
const start = html.lastIndexOf(tag), end = html.lastIndexOf('</script></body>');
assert.ok(start >= 0 && end > start, 'the complete generated canvas is supplied');
const script = html.slice(start + tag.length, end);
const copy = value => JSON.parse(JSON.stringify(value));
const option = {type: 'chat'};
const expected = values.snapshot.result.variables[0].value;

async function canvas(snapshot = 'emptySnapshot', responses = ['write']) {
  let next = 0;
  const sent = [], writes = [], chat = {children: [], addEventListener() {}, querySelectorAll: () => []};
  const w = {
    setTimeout, clearTimeout, customElements: {get: () => true}, IntersectionObserver: class {},
    document: {getElementById: () => chat, querySelectorAll: () => []}, addEventListener() {},
    DshTavern: {postMessage(raw) {
      const packet = JSON.parse(raw); sent.push(packet);
      if (packet.type !== 'call') return;
      const name = packet.method === 'snapshot' ? snapshot : responses[next++];
      if (packet.method !== 'snapshot') {
        assert.equal(packet.method, 'replaceVariables');
        writes.push(copy(packet.params.value));
      }
      assert.ok(name && values[name], 'a response exists for every actual request');
      assert.equal(packet.id, values[name].id, 'the generated reply belongs to this request');
      // The Dart wrapper calls the same production command generator as the
      // view, including the selected-message packing path for a snapshot.
      queueMicrotask(() => vm.runInContext(commands[name], w));
    }},
  };
  w.window = w;
  vm.createContext(w);
  vm.runInContext(script, w);
  await w.dsh.scripts.ready();
  return {w, sent, writes, read: () => copy(w.getVariables(option))};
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
  assert.equal(page.writes.length, 1);
});

test('cache delivery keeps its page guard and does not request another snapshot', async () => {
  const page = await canvas();
  assert.equal(page.w.dsh.page, 0);
  assert.equal(vm.runInContext(commands.staleCache, page.w), false);
  assert.deepEqual(page.read(), {});
  assert.equal(vm.runInContext(commands.cache, page.w), true);
  assert.deepEqual(page.read(), expected);
  assert.equal(page.sent.filter(packet => packet.method === 'snapshot').length, 1);
});

test('ordinary values and error replies keep their commands and add no JSON parse', async () => {
  for (const name of ['emptySnapshot', 'control', 'error']) {
    let parses = 0, captured;
    const dsh = {answer(value) { captured = value; }};
    const JSON = {parse(text) { parses++; return globalThis.JSON.parse(text); }};
    // Isolate command evaluation from the page's existing cache/getter copies.
    vm.runInNewContext(commands[name], {window: {dsh}, dsh, JSON});
    assert.deepEqual(copy(name === 'control' ? captured.result : captured), values[name]);
    assert.equal(parses, 0, name + ' retains its ordinary JSON expression');
  }
  const page = await canvas('emptySnapshot', ['error']);
  const rejected = page.w.dsh.call('replaceVariables', {
    target: {scope: 'chat'}, value: {}, expectedVersion: 'stale',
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

test('a packed snapshot restores text before own-field insert and delete replies', async () => {
  const snapshot = values.packedSnapshot;
  const text = snapshot.result.messages[0].message;
  assert.equal(commands.packedSnapshot.split(text).length - 1, 1,
    'the real command packs the duplicate selected text');
  assert.equal(JSON.stringify(snapshot).split(text).length - 1, 2);
  const page = await canvas('packedSnapshot', ['chain1', 'chain2', 'chain3']);
  assert.equal(page.w.getChatMessages(0)[0].message, text);
  assert.deepEqual(copy(page.w.getChatMessages(0)[0].data), JSON.parse('{"__proto__":"message field"}'));
  const swipes = page.w.getChatMessages(0, {include_swipes: true})[0];
  assert.deepEqual(copy(swipes.swipes), [text]);
  assert.deepEqual(copy(swipes.swipes_data[0]), JSON.parse('{"__proto__":"message field"}'));
  assert.deepEqual(page.read(), {row: {}});
  const inserted = values.chainInsert;
  const pending = page.w.insertVariables(copy(inserted), option);
  assert.deepEqual(page.writes[0], inserted);
  assert.deepEqual(page.read(), inserted);
  assert.deepEqual(copy(await pending), inserted);
  assert.deepEqual(page.read(), inserted);
  // The selected message still wins over chat variables in the merged view.
  assert.deepEqual(copy(page.w.getAllVariables()), {...inserted, ...JSON.parse('{"__proto__":"message field"}')});
  const returned = page.w.getVariables(option);
  returned.row.toString = 'private edit';
  assert.deepEqual(page.read(), inserted);
  for (const [index, path] of ['row.__proto__', '__proto__'].entries()) {
    const answer = await page.w.deleteVariable(path, option);
    assert.equal(answer.delete_occurred, true);
    const kept = values['chain' + (index + 2)].result.value;
    assert.deepEqual(copy(answer.variables), kept);
    assert.deepEqual(page.read(), kept);
    assert.deepEqual(page.writes.at(-1), kept);
    const count = page.writes.length;
    const again = await page.w.deleteVariable(path, option);
    assert.equal(again.delete_occurred, false);
    assert.equal(page.writes.length, count);
  }
  assert.equal(page.sent.filter(packet => packet.method === 'snapshot').length, 1);
  assert.equal(page.writes.length, 3);
});
