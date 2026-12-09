import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_REGEX_NEWLINE_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const rule = (findRegex, replaceString = 'Y', substituteRegex = 0) => ({ effective: true, source: 'character',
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
        variables: [{ target: { scope: 'chat' }, value: { pattern: 'a' } }],
      } }));
    } },
  };
  w.window = w;
  vm.createContext(w);
  vm.runInContext(script, w);
  await w.dsh.scripts.ready();
  let seq = 0;
  return {
    format: (text, destination) => w.formatAsTavernRegexedString(text, 'ai_output', destination),
    sent,
    pattern: value => w.dsh.scripts.deliver({ kind: 'cache', seq: ++seq, delta: {
      baseRevision: 'r', newRevision: 'r', variables: [{ target: { scope: 'chat' }, value: { pattern: value } }],
    } }),
  };
}

function expectText(page, input, expected, label) {
  for (const destination of ['display', 'prompt']) {
    assert.equal(page.format(input, destination), expected, `${label}: ${destination}`);
  }
}

test('raw actual newlines use the first nonempty script-pattern match', async () => {
  // Controlled effective rows; the LF case is the existing raw-pattern-newline-is-truncated oracle.
  for (const separator of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
    const input = `a${separator}b`, page = await canvas([rule(input)]);
    expectText(page, input, `Y${separator}b`, JSON.stringify(separator));
  }
  const leading = await canvas([rule('\r\n\u2028a\nb')]);
  expectText(leading, 'a\nb', 'Y\nb', 'empty first lines');
  const spaces = await canvas([rule('\n  \na')]);
  expectText(spaces, '  \na', 'Y\na', 'a whitespace-only line is a pattern');
  for (const ending of ['\n', '\r\n']) {
    const page = await canvas([rule(`a${ending}`)]);
    expectText(page, 'a\na', 'Y\na', 'raw trailing newline');
  }
});

test('a runtime macro pattern can change between multiline and single-line values', async () => {
  const page = await canvas([rule('{{getvar::pattern}}', 'Y', 1)]);
  for (const [pattern, expected] of [['a\nb', 'Y\nb'], ['b', 'a\nY'], ['\na\nb', 'Y\nb'], ['b', 'a\nY']]) {
    page.pattern(pattern);
    expectText(page, 'a\nb', expected, JSON.stringify(pattern));
  }
  assert.equal(page.sent.filter(packet => packet.method === 'snapshot').length, 1);
  assert.equal(page.sent.filter(packet => packet.type === 'call' && packet.method !== 'snapshot').length, 0);
});

test('runtime patterns containing only line terminators are skipped without an empty match', async () => {
  const page = await canvas([rule('{{getvar::pattern}}', 'unwanted', 1), rule('b')]);
  for (const pattern of ['\n', '\r\n\u2028\u2029']) {
    page.pattern(pattern);
    expectText(page, 'a\nb', 'a\nY', JSON.stringify(pattern));
    expectText(page, 'ab', 'aY', 'no zero-width replacement');
  }
});

test('complete slash expressions, sticky matches and escaped newlines keep their existing behavior', async () => {
  for (const [pattern, input, expected] of [
    ['/a\nb/g', 'a\nb a\nb', 'Y Y'],
    ['/a\nb/y', 'a\nb a\nb', 'Y a\nb'],
    ['/a\\nb/g', 'a\nb a\nb', 'Y Y'],
    ['a\\nb', 'a\nb a\nb', 'Y a\nb'],
    ['a\u0085b', 'a\u0085b', 'Y'],
    ['/(?:)/g', 'x', 'YxY'],
    ['/x/gg', '/x/gg x', '/x/gg x'],
  ]) {
    const page = await canvas([rule(pattern)]);
    expectText(page, input, expected, pattern);
    expectText(page, input, expected, `${pattern}: repeated read`);
  }
});

test('recognized slash newlines use their flags while unmatched flags retain full-string fallback', async () => {
  for (const [pattern, sameText, normalText] of [
    ['/x/g\n', '/Y/g\n', 'Y Y'],
    ['/x/g\r\n', '/Y/g\r\n', 'Y Y'],
    ['\n/x/g', '\n/Y/g', 'Y Y'],
    ['/x/\ng', '/Y/\ng', 'Y x'],
  ]) {
    const page = await canvas([rule(pattern)]);
    expectText(page, pattern, sameText, JSON.stringify(pattern));
    expectText(page, 'x x', normalText, 'recognized literal body and flags');
  }
  for (const pattern of ['/x/z\ntext', '/x/gg\ntext']) {
    const page = await canvas([rule(pattern)]);
    expectText(page, pattern, 'Y', JSON.stringify(pattern));
    expectText(page, 'x x', 'x x', 'unknown or repeated flags keep full-string fallback');
  }
});
