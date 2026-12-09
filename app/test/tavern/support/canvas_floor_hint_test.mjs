import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const ref = nodeId => ({ chatId: 'chat', nodeId });
const row = (id, selected, siblings = [selected]) => ({
  messageId: id, ref: ref(selected), swipes: siblings.map(node => ({ ref: ref(node) })),
});

async function canvas(initial) {
  let current = initial;
  let seq = 0;
  let indexedReads = 0;
  const chat = { addEventListener() {}, children: [] };
  const host = {
    addEventListener() {},
    setTimeout, clearTimeout, document: { getElementById: () => chat },
    customElements: { get: () => true }, IntersectionObserver: class {},
    DshTavern: { postMessage(raw) {
      const { id, method } = JSON.parse(raw);
      if (method !== 'snapshot') return;
      const messages = new Proxy(structuredClone(current), { get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) indexedReads++;
        return Reflect.get(target, key, receiver);
      } });
      queueMicrotask(() => host.dsh.answer({
        id, ok: true, result: { messages, lastSeq: seq, pathRevision: 'r' + seq },
      }));
    } },
  };
  host.window = host;
  vm.runInNewContext(script, host);
  await host.dsh.scripts.ready();
  return {
    message(node, hint) {
      const owner = {
        dataset: { node }, classList: { contains: name => name === 'mes' },
        isConnected: true, getAttribute: name => name === 'mesid' ? hint : null,
      };
      return () => {
        host.document.currentScript = { parentNode: owner };
        try { return host.getCurrentMessageId(); }
        finally { host.document.currentScript = null; }
      };
    },
    reads() { return indexedReads; },
    async replace(next) {
      current = next;
      host.dsh.scripts.deliver({ kind: 'cache', seq: ++seq, delta: {
        baseRevision: 'unavailable', newRevision: 'r' + seq, removedRefs: [ref('retired')],
      } });
      await host.dsh.scripts.ready();
    },
  };
}

test('a confirmed message number needs only its own row on the first and repeated calls', async () => {
  const rows = Array.from({ length: 500 }, (_, id) => row(id, 'node-' + id));
  const c = await canvas(rows);
  const number = c.message('node-499', '499');
  const initial = c.reads();
  assert.equal(number(), 499);
  assert.equal(c.reads() - initial, 1);
  for (let i = 0; i < 20; i++) assert.equal(number(), 499);
  assert.equal(c.reads() - initial, 21);
});

test('old, absent, and malformed numbers never identify a different physical message', async () => {
  const c = await canvas([row(0, 'root'), row(1, 'a', ['a', 'b']), row(2, 'after-a')]);
  const lookup = c.message('a', '1');
  assert.equal(lookup(), 1);
  await c.replace([row(0, 'root'), row(1, 'b', ['a', 'b']), row(2, 'after-b')]);
  assert.equal(lookup(), 1);
  assert.throws(c.message('after-a', '2'), /not called from a message/);
  await c.replace([row(0, 'older'), row(1, 'root'), row(2, 'b', ['a', 'b']), row(3, 'after-b')]);
  assert.equal(lookup(), 2);
  for (const hint of [null, '', '-1', '2.5', '02', 'map', '30']) {
    assert.equal(c.message('b', hint)(), 2);
  }
  await c.replace([row(0, 'root')]);
  assert.throws(lookup, /not called from a message/);
});
