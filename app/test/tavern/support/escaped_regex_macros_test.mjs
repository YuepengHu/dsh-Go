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

async function canvas(rawRule, persona = '我', legacyRegexMacros, messageData = {}) {
  const row = { children: [], addEventListener() {} };
  const resources = (legacy) => ({
    ...(legacy === undefined ? {} : { legacyRegexMacros: legacy }),
    regex: { rules: [{ effective: true, raw: { ...rawRule, markdownOnly: true } }] },
  });
  const ctx = {
    setTimeout, clearTimeout, customElements: { get: () => true }, IntersectionObserver: class {},
    document: { getElementById: () => row }, addEventListener() {},
    DshTavern: { postMessage(raw) {
      const { id, method } = JSON.parse(raw);
      if (method !== 'snapshot') return;
      const result = {
        pathRevision: 'r', lastSeq: 0,
        messages: ['序', '名单', '结尾'].map((message, messageId) => ({ messageId, role: 'assistant', message, data: messageData })),
        resourceRefs: resources(legacyRegexMacros),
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
    setMode(legacy) {
      ctx.dsh.scripts.deliver({ kind: 'cache', seq: ++seq, delta: {
        baseRevision: 'r', newRevision: 'r', resourceRefs: resources(legacy),
      } });
    },
    setCode(code, scope = 'chat') {
      ctx.dsh.scripts.deliver({ kind: 'cache', seq: ++seq, delta: {
        baseRevision: 'r', newRevision: 'r', variables: [{ target: { scope }, value: { code } }],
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

for (const [scope, getter] of [['chat', 'getvar'], ['global', 'getglobalvar']]) {
  test(scope + ' decimal follows the selected macro engine after a settings-only delivery', async () => {
    const page = await canvas({
      placement: [2], findRegex: '/{{' + getter + '::code}}/g', replaceString: 'Y', substituteRegex: 2,
    }, '我', false);
    page.setCode(1.25, scope);
    const input = '1.25 1x25';
    assert.equal(page.format(input), 'Y 1x25');
    page.setMode(true);
    assert.equal(page.format(input), 'Y Y');
    page.setMode(false);
    assert.equal(page.format(input), 'Y 1x25');
  });
}

test('modern escaped getvar normalizes ordinary typed values before matching', async () => {
  const page = await canvas({
    placement: [2], findRegex: '/^{{getvar::code}}$/u', replaceString: 'Y', substituteRegex: 2,
  }, '我', false);
  for (const [value, text] of [
    [{ label: 'a.b' }, '{"label":"a.b"}'], [['a.b', 'c'], '["a.b","c"]'],
    [[2], '2'], [true, '1'], [null, '0'], ['003', '3'], ['  ', '  '],
  ]) {
    page.setCode(value);
    assert.equal(page.format(text), 'Y', JSON.stringify(value));
    if (text.includes('.')) assert.equal(page.format(text.replace('.', 'x')), text.replace('.', 'x'));
  }
});

test('a message variable contributes its rendered JSON text to both escaped engines', async () => {
  const rule = {
    placement: [2], findRegex: '/^{{get_message_variable::code}}$/u', replaceString: 'Y', substituteRegex: 2,
  };
  for (const legacy of [true, false]) {
    const page = await canvas(rule, '我', legacy, { code: ['a.b', 1.25] });
    assert.equal(page.format('["a.b",1.25]'), 'Y');
    assert.equal(page.format('["axb",1.25]'), '["axb",1.25]');
  }
});

test('raw searches, replacement text and a snapshot without an engine choice keep their existing text', async () => {
  const rule = { placement: [2], findRegex: '/{{getvar::code}}/g', replaceString: '{{getvar::code}}' };
  for (const legacy of [false, true, undefined]) {
    const page = await canvas({ ...rule, substituteRegex: legacy === undefined ? 2 : 1 }, '我', legacy);
    page.setCode(1.25);
    assert.equal(page.format('1x25'), '1.25');
  }
});
