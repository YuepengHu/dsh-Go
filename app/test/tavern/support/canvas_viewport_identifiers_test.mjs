import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The Dart wrapper writes the unchanged production frames constant.
// These checks cover CSS text conversion, not CSS parsing or layout.
const context = { dsh: {} };
vm.runInNewContext(
  readFileSync(process.env.DSH_VIEWPORT_IDENTIFIERS_JS, 'utf8'),
  context,
);

test('direct non-ASCII identifier text remains literal', () => {
  const css = [
    '.面板10vh { --间距10vh: teal; color: var(--间距10vh); }',
    '.𠀀10vh { --𠀀2vh: coral; color: var(--𠀀2vh); }',
  ].join('\n');
  assert.equal(context.frontVh(css), css);
});

test('non-ASCII unit suffixes remain part of the dimension token', () => {
  // Unknown dimensions are valid custom-property values, not viewport lengths.
  const css = ':root { --dimension: 10vh字; --other: 5vh𠀀; }';
  assert.equal(context.frontVh(css), css);
});

test('separated viewport lengths still convert and literals remain intact', () => {
  const literal = 'content:"10vh";background:url(10vh);/* 10vh */';
  assert.equal(
    context.frontVh(literal + 'height:10vh;top:-2vh;min-height:.5dvh'),
    literal + 'height:calc(var(--dsh-vh) * 10);top:calc(var(--dsh-vh) * -2);min-height:calc(var(--dsh-vh) * .5)',
  );
});
