import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_EMPTY_REGEX_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const rule = (findRegex, replaceString) => ({ effective: true, source: 'character',
  raw: { placement: [2], markdownOnly: true, promptOnly: true, findRegex, replaceString } });

async function canvas(rules) {
  const sent = [], chat = { children: [], addEventListener() {} };
  const w = {
    setTimeout, clearTimeout, customElements: { get: () => true }, IntersectionObserver: class {},
    document: { getElementById: () => chat }, addEventListener() {},
    DshTavern: { postMessage(raw) {
      const packet = JSON.parse(raw); sent.push(packet);
      if (packet.method !== 'snapshot') return;
      queueMicrotask(() => w.dsh.answer({ id: packet.id, ok: true, result: {
        pathRevision: 'r', resourceRefs: { regex: { rules } }, variables: [],
      } }));
    } },
  };
  w.window = w;
  vm.createContext(w);
  vm.runInContext(script, w);
  await w.dsh.scripts.ready();
  return { format: (...args) => w.formatAsTavernRegexedString(...args), sent };
}

test('empty display and prompt inputs do not create replacement content', async () => {
  const { format, sent } = await canvas([rule('/(?:)/g', '<p>状态栏</p>')]);
  for (const destination of ['display', 'prompt']) {
    assert.equal(format('', 'ai_output', destination), '');
  }
  assert.equal(sent.filter(p => p.method === 'snapshot').length, 1);
  assert.equal(sent.filter(p => p.type === 'call' && p.method !== 'snapshot').length, 0);
});

test('a later rule cannot revive text cleared by an earlier rule', async () => {
  const { format } = await canvas([rule('/^正文$/', ''), rule('/^$/', '重新出现')]);
  for (const destination of ['display', 'prompt']) {
    assert.equal(format('正文', 'ai_output', destination), '');
    assert.equal(format('别句', 'ai_output', destination), '别句');
  }
});

test('nonempty whitespace and zero-width matches keep their replacements', async () => {
  const whitespace = await canvas([rule('/^[\\s\\S]*$/', '状态')]);
  const zeroWidth = await canvas([rule('/(?:)/g', '_')]);
  for (const destination of ['display', 'prompt']) {
    for (const input of [' ', '\n']) assert.equal(whitespace.format(input, 'ai_output', destination), '状态');
    assert.equal(zeroWidth.format('x', 'ai_output', destination), '_x_');
  }
});

test('empty input still validates source and destination', async () => {
  const { format } = await canvas([]);
  assert.throws(() => format('', 'unknown-source', 'display'), { name: 'TypeError' });
  assert.throws(() => format('', 'ai_output', 'unknown-destination'), { name: 'TypeError' });
});
