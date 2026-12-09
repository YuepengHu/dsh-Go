import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_REGEX_LITERAL_NEWLINE_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));

async function canvas() {
  const sent = [], chat = { children: [], addEventListener() {} };
  const w = {
    setTimeout, clearTimeout, customElements: { get: () => true }, IntersectionObserver: class {},
    document: { getElementById: () => chat }, addEventListener() {},
    DshTavern: { postMessage(raw) {
      const packet = JSON.parse(raw); sent.push(packet);
      if (packet.method !== 'snapshot') return;
      queueMicrotask(() => w.dsh.answer({ id: packet.id, ok: true, result: {
        pathRevision: 'r', resourceRefs: { regex: { rules: [{ effective: true, source: 'character', raw: {
          placement: [2], markdownOnly: true, promptOnly: true,
          findRegex: '{{getvar::pattern}}', replaceString: 'Y', substituteRegex: 1,
        } }] } }, variables: [{ target: { scope: 'chat' }, value: { pattern: 'x' } }],
      } }));
    } },
  };
  w.window = w; vm.createContext(w); vm.runInContext(script, w);
  await w.dsh.scripts.ready();
  let seq = 0;
  return {
    sent,
    format: (text, destination) => w.formatAsTavernRegexedString(text, 'ai_output', destination),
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

test('runtime slash patterns can have leading or trailing actual newlines', async () => {
  // Nonempty mode-1 source; rules and cache delivery are controlled by this fixture.
  const page = await canvas();
  for (const [pattern, input, expected] of [
    ['/x/g\n', 'x x', 'Y Y'],
    ['\n/x/g', 'x x', 'Y Y'],
    ['/x/\ng', 'x\ng', 'Y\ng'], // Existing parser-ignores-after-newline oracle.
    ['x', 'x x', 'Y x'],
  ]) {
    page.pattern(pattern);
    expectText(page, input, expected, JSON.stringify(pattern));
  }
  assert.equal(page.sent.filter(packet => packet.method === 'snapshot').length, 1);
  assert.equal(page.sent.filter(packet => packet.type === 'call' && packet.method !== 'snapshot').length, 0);
});

test('newline literal recognition keeps script flag fallback and unsupported-flag rules', async () => {
  const page = await canvas();
  for (const pattern of ['/x/z\n', '/x/gg\n', '/x/xx\n', '\n/x/y']) {
    page.pattern(pattern);
    expectText(page, pattern, 'Y', `whole-string fallback: ${JSON.stringify(pattern)}`);
    expectText(page, 'x x', 'x x', 'unknown or repeated script flags are not adopted');
  }
  for (const flag of ['x', 'X', 'U', 'A', 'J']) {
    const pattern = `\n/x/${flag}`;
    page.pattern(pattern);
    expectText(page, pattern, pattern, `unsupported script flag: ${flag}`);
    expectText(page, 'x x', 'x x', 'an incompatible rule is skipped');
  }
  page.pattern('/x/g\n');
  expectText(page, 'x x', 'Y Y', 'a later compatible runtime pattern is used');
});

test('complete literals and ordinary raw patterns retain their current behavior', async () => {
  const page = await canvas();
  for (const [pattern, input, expected] of [
    ['x', 'x x', 'Y x'],
    ['x\\nx', 'x\nx x\nx', 'Y x\nx'],
    ['/x/g', 'x x', 'Y Y'],
    ['/x/y', 'x x', 'Y x'],
    ['/x\nx/g', 'x\nx x\nx', 'Y Y'],
    ['/x/gg', '/x/gg x', '/x/gg x'],
  ]) {
    page.pattern(pattern);
    expectText(page, input, expected, JSON.stringify(pattern));
    expectText(page, input, expected, 'repeated read');
  }
});
