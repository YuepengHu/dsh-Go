import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));

async function canvas(rows) {
  const chat = { children: [], addEventListener() {} };
  const host = {
    setTimeout, clearTimeout, addEventListener() {}, document: { getElementById: () => chat },
    customElements: { get: () => true }, IntersectionObserver: class {},
    DshTavern: { postMessage(raw) {
      const { id, method } = JSON.parse(raw);
      if (method === 'snapshot') queueMicrotask(() => host.dsh.answer({
        id, ok: true, result: { messages, lastSeq: 0, pathRevision: 'r' },
      }));
    } },
  };
  const messages = rows.map((row, id) => ({
    ref: { chatId: 'chat', nodeId: 'node-' + id }, messageId: id, role: 'assistant', ...row,
  }));
  host.window = host;
  vm.createContext(host);
  vm.runInContext(script, host);
  await host.dsh.scripts.ready();
  return host;
}

const plain = value => JSON.parse(JSON.stringify(value));

for (const includeSwipes of [false, true]) {
  test('long texts avoid JSON encoding with include_swipes=' + includeSwipes, async () => {
    const marker = 'chat-message-text-';
    const body = marker + '一"\\\n🍃'.repeat(2048);
    const host = await canvas([{ message: 'earlier' }, {
      name: 'speaker', message: body, swipeId: 1, swipes: [{ text: '' }, { text: body }],
    }]);
    let encoded = 0;
    host.JSON = {
      parse: JSON.parse,
      stringify(value) {
        const json = JSON.stringify(value);
        if (json && json.includes(marker)) encoded++;
        return json;
      },
    };
    const rows = host.getChatMessages(-1, { include_swipes: includeSwipes });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].message_id, 1);
    if (includeSwipes) {
      assert.equal(rows[0].swipe_id, 1);
      assert.deepEqual(Array.from(rows[0].swipes), ['', body]);
    } else {
      assert.equal(rows[0].message, body);
    }
    assert.equal(encoded, 0, 'message text entered JSON.stringify');
  });
}

test('each read detaches its arrays, mutable fields and swipe information', async () => {
  const host = await canvas([{
    name: 'speaker', message: 'now', data: { stats: [1] }, extra: { style: ['A'] }, swipeId: 1,
    swipes: [{ text: 'earlier', data: { n: [0] }, info: { extra: ['B'] } }, { text: 'now' }],
  }]);
  const read = swipes => host.getChatMessages(0, { include_swipes: swipes });
  const active = read(false), all = read(true);
  const expected = plain([active, all]);
  assert.deepEqual(Object.keys(active[0]), ['message_id', 'name', 'role', 'is_hidden', 'message', 'data', 'extra']);
  assert.deepEqual(Object.keys(all[0]), ['message_id', 'name', 'role', 'is_hidden', 'swipe_id', 'swipes', 'swipes_data', 'swipes_info']);
  active[0].message = 'changed';
  active[0].data.stats[0]++;
  active[0].extra.style.pop();
  active.pop();
  all[0].swipes[0] = 'changed';
  all[0].swipes_data[0].n.push(4);
  all[0].swipes_info[0].extra.length = 0;
  all[0].swipes_info.pop();
  assert.deepEqual(plain([read(false), read(true)]), expected);
});

test('missing, null and unusual JSON values retain their field and array shape', async () => {
  const host = await canvas([
    {}, { name: null, message: null, data: null, swipes: [] },
    { message: { lines: ['x'] }, extra: null, swipes: [{}, { text: null }, { text: '' }, { text: ['v'] }, { text: 0 }] },
    { message: '', swipes: [] },
  ]);
  const read = swipes => host.getChatMessages('0-3', { include_swipes: swipes });
  const active = read(false), all = read(true);
  assert.deepEqual(Object.keys(active[0]), ['message_id', 'role', 'is_hidden', 'data', 'extra']);
  assert.deepEqual(plain(active.map(m => m.message)), [null, null, { lines: ['x'] }, '']);
  assert.equal(active[1].name, null);
  assert.equal(active[1].data, null);
  assert.deepEqual(plain(all.map(m => m.swipes)), [[null], [null], [null, null, '', ['v'], 0], ['']]);
  assert.deepEqual(plain(all.map(m => m.swipes_data)), [[{}], [null], [{}, {}, {}, {}, {}], [{}]]);
  active[2].message.lines.pop();
  all[2].swipes[3].pop();
  assert.deepEqual(plain(read(false)[2].message), { lines: ['x'] });
  assert.deepEqual(plain(read(true)[2].swipes[3]), ['v']);
});
