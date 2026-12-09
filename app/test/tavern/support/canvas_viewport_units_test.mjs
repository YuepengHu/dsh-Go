import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The Dart wrapper writes the production frames constant unchanged. These
// checks cover its CSS text conversion, not browser parsing or layout.
const context = { dsh: {} };
vm.runInNewContext(readFileSync(process.env.DSH_VIEWPORT_UNITS_JS, 'utf8'), context);

test('viewport lengths keep an explicit sign inside the converted value', () => {
  assert.equal(
    context.frontVh('.card{height:+100vh;transform:translateY(+.5dvh);margin-top:-.25lvh}'),
    '.card{height:calc(var(--dsh-vh) * +100);transform:translateY(calc(var(--dsh-vh) * +.5));margin-top:calc(var(--dsh-vh) * -.25)}',
  );
});

test('viewport lengths convert the entire scientific notation number', () => {
  assert.equal(
    context.frontVh('min-height:1e2vh;max-height:1e+2dvh;top:1e-2lvh;transform:translateY(-.5E+2svh)'),
    'min-height:calc(var(--dsh-vh) * 1e2);max-height:calc(var(--dsh-vh) * 1e+2);top:calc(var(--dsh-vh) * 1e-2);transform:translateY(calc(var(--dsh-vh) * -.5E+2))',
  );
});

test('quoted text, URLs, comments and neighbouring identifiers remain literal', () => {
  const literal = 'content:"+100vh 1e2vh";background:url(1e+2vh.svg);/* -.5E+2svh */--a:foo100vh;--b:100vh-wide;--c:100vha;';
  assert.equal(context.frontVh(literal + 'height:100vh'), literal + 'height:calc(var(--dsh-vh) * 100)');
});
