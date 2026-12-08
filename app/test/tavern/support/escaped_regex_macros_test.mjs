import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_ESCAPED_REGEX_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const pageScript = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const oracle = JSON.parse(readFileSync(
  new URL('../../../../packages/dsh_tavern/test/fixtures/regex-oracle.json', import.meta.url), 'utf8',
)).cases;

async function canvas(rawRule, persona = '我') {
  const row = { children: [], addEventListener() {} };
  const ctx = {
    setTimeout, clearTimeout, customElements: { get: () => true }, IntersectionObserver: class {},
    document: { getElementById: () => row }, addEventListener() {},
    DshTavern: { postMessage(raw) {
      const { id, method } = JSON.parse(raw);
      if (method !== 'snapshot') return;
      const result = {
        pathRevision: 'r', lastSeq: 0,
        messages: ['序', '名单', '结尾'].map((message, messageId) => ({ messageId, role: 'assistant', message })),
        resourceRefs: { regex: { rules: [{ effective: true, raw: { ...rawRule, markdownOnly: true } }] } },
      };
      queueMicrotask(() => ctx.dsh.answer({ id, ok: true, result }));
    } },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(pageScript, ctx);
  await ctx.dsh.scripts.ready();
  ctx.dsh.setPersonas({ current: 'p', list: [{ id: 'p', name: persona }] });
  let seq = 0;
  return {
    format: (text) => ctx.formatAsTavernRegexedString(text, 'ai_output', 'display', { depth: 1 }),
    setCode(code) {
      ctx.dsh.scripts.deliver({ kind: 'cache', seq: ++seq, delta: {
        baseRevision: 'r', newRevision: 'r', variables: [{ target: { scope: 'chat' }, value: { code } }],
      } });
    },
  };
}

for (const name of [
  'raw-pattern-macro', 'legacy-true-means-raw', 'escaped-pattern-macro', 'string-number-means-escaped',
  'sanitizer-only-macro-values', 'sanitizer-all-controls-and-syntax',
]) {
  test('display matches the native regex oracle: ' + name, async () => {
    const sample = oracle.find((item) => item.name === name);
    const page = await canvas(sample.global[0], sample.macros.user);
    assert.equal(page.format(sample.input), sample.expected.output);
  });
}

for (const mode of [0, '0', false]) {
  test('mode ' + JSON.stringify(mode) + ' keeps macros literal in the search pattern', async () => {
    const page = await canvas({
      placement: [2], findRegex: '/{{user}}/g', replaceString: 'Y', substituteRegex: mode,
    }, 'a.b');
    assert.equal(page.format('{{user}} a.b axb'), 'Y a.b axb');
  });
}

test('a roster edit changes only literal matches and preserves the authored captures and flags', async () => {
  const page = await canvas({
    placement: [2], findRegex: '/(id):{{getvar::code}}/giu', replaceString: '[$1]', substituteRegex: 2,
  });
  const text = 'Id:码.A id:码XA ID:码(B) id:码B';
  page.setCode('码.A');
  assert.equal(page.format(text), '[Id] id:码XA ID:码(B) id:码B');
  page.setCode('码(B)');
  assert.equal(page.format(text), 'Id:码.A id:码XA [ID] id:码B');
  page.setCode('码.A');
  assert.equal(page.format(text), '[Id] id:码XA ID:码(B) id:码B');
});
