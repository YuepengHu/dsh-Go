import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const oracle = JSON.parse(fs.readFileSync(new URL(
  '../../../../packages/dsh_tavern/test/fixtures/regex-oracle.json', import.meta.url,
)));

async function canvas(rules, onReady, diagnostics = []) {
  let request;
  const chat = { children: [], addEventListener() {} };
  const window = {
    setTimeout, clearTimeout, addEventListener() {},
    document: { getElementById: () => chat },
    customElements: { get: () => true },
    IntersectionObserver: class {},
    DshTavern: { postMessage: value => { request = JSON.parse(value); } },
  };
  window.window = window;
  vm.createContext(window);
  vm.runInContext(script, window);
  const ready = window.dsh.scripts.ready();
  const regex = { rules: rules.map((raw, i) => diagnostics[i] ? { effective: true, raw, diagnostics: diagnostics[i] } : { effective: true, raw }) };
  window.dsh.answer({
    id: request.id, ok: true,
    result: { messages: [], variables: [], lastSeq: 0, pathRevision: 'r', resourceRefs: { regex } },
  });
  await ready;
  onReady?.(window);
  return (text, destination = 'display') => window.formatAsTavernRegexedString(text, 'ai_output', destination);
}

const rule = (findRegex, replaceString, trimStrings = []) => ({
  findRegex, replaceString, trimStrings, placement: [2], markdownOnly: true, promptOnly: true,
});

test('the canvas uses the display fallback for an invalid trim and preserves valid oracle values', async () => {
  for (const name of [
    'offset-with-trim-error', 'offset-zero-falsy', 'offset-and-input-slots',
    'numbered-named-unmatched-groups', 'trim-order-is-literal', 'trim-cjk-emoji',
  ]) {
    const fixture = oracle.cases.find(sample => sample.name === name);
    const format = await canvas(fixture.global.map(raw => ({ ...raw, markdownOnly: true })));
    assert.equal(format(fixture.input), fixture.expected.error ? fixture.input : fixture.expected.output, name);
  }
});

test('an invalid later match rolls back its whole rule and the next rule sees prior successful edits', async () => {
  const format = await canvas([
    rule('/Q/g', 'x'),
    rule('/x/g', '<b>$1</b>', ['~']),
    rule('/x/g', 'done'),
  ]);
  assert.equal(format('Q🙂x'), 'done🙂done');
});

test('a positive UTF-16 offset needs an empty trim list to serve as replacement text', async () => {
  for (const trims of [[], ['~'], ['3'], ['']]) {
    const format = await canvas([rule('/x/g', '<b>$1</b>', trims)]);
    assert.equal(format('x'), '<b></b>');
    assert.equal(format('🙂ax'), trims.length ? '🙂ax' : '🙂a<b>3</b>');
  }
});

test('sparse display rules also skip malformed trim fields', async () => {
  for (const trims of [[null], [false], [0], ['q', null], 'q']) {
    const format = await canvas([rule('/x/g', '$1', trims)]);
    assert.equal(format('ax'), 'ax');
    assert.equal(format('ax', 'prompt'), 'a1');
  }
});

test('display skips the entire rule rejected by the engine before running its replacement', async () => {
  const invalid = { status: 'incompatible', code: 'invalid-script' };
  const other = { code: 'literal-fallback' };
  for (const trims of [[null], ['q', null], [null, 'q'], 'q']) {
    for (const [pattern, replacement, prompt] of [['x', '$1', 'a1'], ['(x)', 'ok-$1', 'aok-x']]) {
      const format = await canvas(
        [rule(pattern, replacement, trims), rule('x', 'done')],
        undefined, [[other, invalid], [other]],
      );
      assert.equal(format('ax'), 'adone');
      assert.equal(format('ax', 'prompt'), prompt.replace('x', 'done'));
    }
  }
});

test('only the known display trim error is handled at the rule boundary', async () => {
  const error = new Error('interrupted while trimming a real capture');
  const format = await canvas([rule('/(x)/g', '$1', ['X'])], window => {
    window.testError = error;
    vm.runInContext(`
      const split = String.prototype.split;
      String.prototype.split = function (separator, limit) {
        if (separator === 'X') throw window.testError;
        return split.call(this, separator, limit);
      };
    `, window);
  });
  assert.throws(() => format('x'), actual => actual === error);
  assert.throws(() => format('x', 'unknown'), /destination/);
});
