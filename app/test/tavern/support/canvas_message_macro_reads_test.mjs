import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));

async function canvas() {
  const calls = [];
  const chat = { children: [], addEventListener() {}, querySelectorAll: () => [] };
  const host = {
    addEventListener() {},
    document: { body: { scrollHeight: 0 }, getElementById: id => id === 'chat' ? chat : null, querySelectorAll: () => [] },
    setTimeout, clearTimeout, scrollTo() {}, customElements: { get: () => true },
    IntersectionObserver: class { observe() {} unobserve() {} takeRecords() { return []; } },
    DshTavern: { postMessage(raw) { calls.push(JSON.parse(raw)); } },
  };
  host.window = host;
  vm.runInNewContext(script, host);
  let reads = 0;
  async function load(chapter, seq) {
    if (seq) host.dsh.scripts.deliver({ kind: 'cache', seq, delta: { baseRevision: 'expired', newRevision: 'r' + seq } });
    const ready = host.dsh.scripts.ready();
    const messages = [{ ref: { chatId: 'chat', nodeId: 'one' }, messageId: 0, role: 'assistant',
      data: { chapter, places: ['北', '南'] } }];
    const counted = new Proxy(messages, { get(rows, key, receiver) {
      if (key === '0') reads++;
      return Reflect.get(rows, key, receiver);
    } });
    host.dsh.answer({ id: calls.filter(c => c.method === 'snapshot').at(-1).id, ok: true,
      result: { messages: counted, variables: [], pathRevision: 'r' + seq, lastSeq: seq } });
    await ready;
    reads = 0;
  }
  await load('春', 0);
  return { host, load, reads: () => reads };
}

test('only message macros read message variables and both forms share that read within one substitution', async () => {
  const { host, load, reads } = await canvas();
  assert.equal(host.substitudeMacros('普通 {{lastMessageId}} {{unknown}}'), '普通 0 {{unknown}}');
  assert.equal(reads(), 0);
  const template = '{{get_message_variable::chapter}}|{{format_message_variable::places[1]}}|{{get_message_variable::missing}}';
  assert.equal(host.substitudeMacros(template), '春|南|{{get_message_variable::missing}}');
  assert.equal(reads(), 1);
  await load('夏', 1);
  assert.equal(host.substitudeMacros(template), '夏|南|{{get_message_variable::missing}}');
  assert.equal(reads(), 1);
});
