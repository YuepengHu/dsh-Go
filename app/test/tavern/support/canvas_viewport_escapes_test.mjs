import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The Dart wrapper writes the production frames constant.
// These checks cover CSS text conversion, not CSS parsing or layout.
const context = { dsh: {} };
vm.runInNewContext(
  readFileSync(process.env.DSH_VIEWPORT_ESCAPES_JS, 'utf8'),
  context,
);

test('escaped identifier names keep text after a hex terminator', () => {
  assert.equal(
    context.frontVh(String.raw`.\61 5vh{--\61 10vh:1;height:2vh}`),
    String.raw`.\61 5vh{--\61 10vh:1;height:calc(var(--dsh-vh) * 2)}`,
  );
});

test('six-digit, CRLF, and non-hex escapes preserve identifier tails', () => {
  assert.equal(
    context.frontVh('.\\000061 5vh,.\\61\r\n6vh,.\\ 7vh{height:8vh}'),
    '.\\000061 5vh,.\\61\r\n6vh,.\\ 7vh{height:calc(var(--dsh-vh) * 8)}',
  );
});

test('escaped unit suffixes remain part of the dimension token', () => {
  // Unknown dimensions are custom-property values, not viewport lengths.
  assert.equal(
    context.frontVh(String.raw`a{--first:10vh\61;--second:10vh\+;height:2vh}`),
    String.raw`a{--first:10vh\61;--second:10vh\+;height:calc(var(--dsh-vh) * 2)}`,
  );
});

test('real separators convert viewport lengths while literals remain intact', () => {
  const literals = 'content:"20vh";background:url(30vh);/*40vh*/';
  assert.equal(
    context.frontVh(String.raw`--parts:\61  5vh;--slashes:\\61 5vh;--limit:\0000615 5vh;top:-.5vh;width:10vh;` + literals),
    String.raw`--parts:\61  calc(var(--dsh-vh) * 5);--slashes:\\61 calc(var(--dsh-vh) * 5);--limit:\0000615 calc(var(--dsh-vh) * 5);top:calc(var(--dsh-vh) * -.5);width:calc(var(--dsh-vh) * 10);` + literals,
  );
});
