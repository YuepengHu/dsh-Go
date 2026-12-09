import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The Dart wrapper supplies the complete production frames constant.
// These checks cover CSS text conversion, not browser parsing or layout.
const context = { dsh: {} };
vm.runInNewContext(readFileSync(process.env.DSH_VIEWPORT_STRINGS_JS, 'utf8'), context);

test('viewport-like text stays literal across quoted line continuations', () => {
  const continuation = '\\' + '\n';
  const literal = '.a::before{content:"value' + continuation + '10vh"}' +
    ".b::before{content:'value" + continuation + "20vh'}";
  assert.equal(
    context.frontVh(literal + '.card{height:10vh}'),
    literal + '.card{height:calc(var(--dsh-vh) * 10)}',
  );
});

test('quoted CRLF continuations retain their original text', () => {
  const continuation = '\\' + '\r\n';
  const literal = 'content:"value' + continuation + '10vh";--label:\'value' +
    continuation + '20vh\';';
  assert.equal(
    context.frontVh(literal + 'height:20vh'),
    literal + 'height:calc(var(--dsh-vh) * 20)',
  );
});

test('escaped quotes and other literals preserve ordinary length conversion', () => {
  const literal = String.raw`content:"value\"10vh";--label:'it\'s 20vh';background:url(30vh.svg);/* 40vh */`;
  assert.equal(
    context.frontVh(literal + 'height:.5dvh;top:-2vh'),
    literal + 'height:calc(var(--dsh-vh) * .5);top:calc(var(--dsh-vh) * -2)',
  );
});
