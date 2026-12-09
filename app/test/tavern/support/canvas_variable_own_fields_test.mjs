import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_VARIABLE_OWN_FIELDS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const start = html.lastIndexOf(tag);
const end = html.lastIndexOf('</script></body>');
assert.ok(start >= 0 && end > start, 'the complete generated canvas script is present');
const script = html.slice(start + tag.length, end);
const copy = value => JSON.parse(JSON.stringify(value));
const option = { type: 'chat' };

async function canvas(initial = {}) {
  let stored = copy(initial), revision = 1;
  const writes = [], sent = [];
  const chat = { children: [], addEventListener() {}, querySelectorAll: () => [] };
  const w = {
    setTimeout, clearTimeout, customElements: { get: () => true }, IntersectionObserver: class {},
    document: { getElementById: () => chat, querySelectorAll: () => [] }, addEventListener() {},
    DshTavern: { postMessage(raw) {
      const packet = JSON.parse(raw); sent.push(packet);
      if (packet.type !== 'call') return;
      let result;
      if (packet.method === 'snapshot') {
        result = { lastSeq: 0, pathRevision: 'r', resourceRefs: {}, variables: [
          { target: { scope: 'chat' }, version: 'v1', value: copy(stored) },
        ] };
      } else {
        assert.equal(packet.method, 'replaceVariables');
        assert.deepEqual(packet.params.target, { scope: 'chat' });
        stored = copy(packet.params.value);
        writes.push(copy(packet.params.value));
        result = { target: packet.params.target, version: 'v' + (++revision), value: copy(stored) };
      }
      // A controlled raw reply isolates the mutation helpers. Production reply
      // commands are exercised by canvas_json_arguments_test.mjs.
      queueMicrotask(() => vm.runInContext(
        'dsh.answer(' + JSON.stringify({ id: packet.id, ok: true, result }) + ')', w,
      ));
    } },
  };
  w.window = w; vm.createContext(w); vm.runInContext(script, w);
  await w.dsh.scripts.ready();
  return {
    api: w, writes, sent,
    read: () => copy(w.getVariables(option)),
    stored: () => copy(stored),
  };
}

test('insert creates new own JSON fields at the top level and in nested objects', async () => {
  const page = await canvas({ row: {} });
  // These are data fields parsed from JSON, not custom instances or accessors.
  const value = JSON.parse('{"constructor":"建筑师","toString":"说明","hasOwnProperty":"标记","ordinary":1,"row":{"constructor":2,"toString":3,"hasOwnProperty":4}}');
  const pending = page.api.insertVariables(value, option);
  assert.deepEqual(page.writes, [value], 'the actual outgoing JSON retains every new field');
  assert.deepEqual(page.read(), value, 'the synchronous pending view retains the fields');
  const result = await pending;
  assert.deepEqual(copy(result), value);
  assert.deepEqual(page.read(), value);
  assert.deepEqual(page.stored(), value);
  result.row.constructor = 'only this return';
  assert.deepEqual(page.read(), value, 'a returned object is independent of the cache');
});

test('insert retains existing zero false null and whole arrays', async () => {
  const initial = JSON.parse('{"constructor":0,"toString":false,"hasOwnProperty":null,"list":["kept"],"row":{"constructor":0,"toString":false,"hasOwnProperty":null}}');
  const page = await canvas(initial);
  const value = JSON.parse('{"constructor":1,"toString":1,"hasOwnProperty":1,"list":["replacement"],"row":{"constructor":1,"toString":1,"hasOwnProperty":1,"newField":"new"}}');
  const expected = copy(initial); expected.row.newField = 'new';
  const result = await page.api.insertVariables(value, option);
  assert.deepEqual(page.writes, [expected]);
  assert.deepEqual(copy(result), expected);
  assert.deepEqual(page.read(), expected);
  assert.deepEqual(page.stored(), expected);
});

test('delete reports no change and sends no write for absent own fields', async () => {
  const page = await canvas({ row: {}, list: ['a'] });
  for (const path of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'row.constructor', 'missing.field', 'list[9]']) {
    const result = await page.api.deleteVariable(path, option);
    assert.deepEqual(copy(result), { variables: { row: {}, list: ['a'] }, delete_occurred: false }, path);
    assert.equal(page.writes.length, 0, path + ': no replacement is sent');
    assert.deepEqual(page.read(), { row: {}, list: ['a'] });
  }
  assert.equal(page.sent.filter(packet => packet.method === 'snapshot').length, 1);
});

test('delete retains existing nested own-field and array-index behavior', async () => {
  const initial = JSON.parse('{"constructor":{"toString":0},"hasOwnProperty":false,"list":["a","b","c"]}');
  const page = await canvas(initial);
  for (const path of ['constructor.toString', 'hasOwnProperty', 'list[1]']) {
    const result = await page.api.deleteVariable(path, option);
    assert.equal(result.delete_occurred, true, path);
    assert.deepEqual(copy(result.variables), page.read());
    assert.deepEqual(page.stored(), page.read());
  }
  const expected = { constructor: {}, list: ['a', 'c'] };
  assert.deepEqual(page.read(), expected);
  assert.equal(page.writes.length, 3);
  assert.deepEqual(page.writes.at(-1), expected);
});

test('inserting a JSON __proto__ data field preserves it in the outgoing value', async () => {
  const page = await canvas();
  const value = JSON.parse('{"__proto__":{"note":"普通字段"}}');
  const pending = page.api.insertVariables(value, option);
  assert.deepEqual(page.writes, [value]);
  assert.equal(Object.hasOwn(page.writes[0], '__proto__'), true);
  // This case isolates the outgoing field. The native command suite also
  // checks the completed return and subsequent reads of this field.
  await pending;
});
