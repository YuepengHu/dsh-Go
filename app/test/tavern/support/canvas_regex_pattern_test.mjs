import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_REGEX_PATTERN_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const rule = (findRegex, replaceString, substituteRegex = 0) => ({ effective: true, source: 'character',
  raw: { placement: [2], markdownOnly: true, promptOnly: true, findRegex, replaceString, substituteRegex } });

async function canvas(rules) {
  const sent = [], chat = { children: [], addEventListener() {} };
  const w = {
    setTimeout, clearTimeout, customElements: { get: () => true }, IntersectionObserver: class {},
    document: { getElementById: () => chat }, addEventListener() {},
    DshTavern: { postMessage(raw) {
      const packet = JSON.parse(raw); sent.push(packet);
      if (packet.method !== 'snapshot') return;
      queueMicrotask(() => w.dsh.answer({ id: packet.id, ok: true, result: {
        pathRevision: 'r', resourceRefs: { regex: { rules } },
        variables: [{ target: { scope: 'chat' }, value: { pattern: '' } }],
      } }));
    } },
  };
  w.window = w;
  vm.createContext(w);
  vm.runInContext(script, w);
  await w.dsh.scripts.ready();
  let seq = 0;
  return { format: (text, destination = 'display') => w.formatAsTavernRegexedString(text, 'ai_output', destination), sent,
    pattern: value => w.dsh.scripts.deliver({ kind: 'cache', seq: ++seq, delta: {
      baseRevision: 'r', newRevision: 'r', variables: [{ target: { scope: 'chat' }, value: { pattern: value } }],
    } }),
  };
}

test('a controlled empty-pattern snapshot row does not insert replacement text', async () => {
  const { format } = await canvas([rule('', '状态')]);
  for (const destination of ['display', 'prompt']) assert.equal(format('x', destination), 'x');
});

test('runtime patterns can become empty and later become usable again', async () => {
  const { format, pattern, sent } = await canvas([rule('{{getvar::pattern}}', '状态', 1)]);
  for (const [value, expected] of [['', 'x'], ['x', '状态'], ['', 'x'], ['x', '状态']]) {
    pattern(value);
    for (const destination of ['display', 'prompt']) assert.equal(format('x', destination), expected);
  }
  assert.equal(sent.filter(p => p.method === 'snapshot').length, 1);
  assert.equal(sent.filter(p => p.type === 'call' && p.method !== 'snapshot').length, 0);
});

test('skipping a controlled empty-pattern row still runs later eligible rules', async () => {
  const { format } = await canvas([rule('', '多余'), rule('/x/g', '正文')]);
  for (const destination of ['display', 'prompt']) assert.equal(format('x', destination), '正文');
});

test('explicit zero-width, whitespace and ordinary patterns still match', async () => {
  for (const [pattern, input, expected] of [['/(?:)/g', 'x', '_x_'], [' ', 'a b', 'a_b'], ['/x/g', 'x', '_']]) {
    const { format } = await canvas([rule(pattern, '_')]);
    for (const destination of ['display', 'prompt']) assert.equal(format(input, destination), expected);
  }
});
