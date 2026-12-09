import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const input = JSON.parse(readFileSync(process.env.DSH_ISLAND_JSON_INPUT, 'utf8'));
const copy = value => JSON.parse(JSON.stringify(value));

function open(html) {
  const output = { textContent: 'waiting' };
  const island = { getBoundingClientRect: () => ({ height: 24 }) };
  const document = { addEventListener() {}, getElementById: id => id === 'output' ? output : island };
  const w = { document, addEventListener() {}, setTimeout: () => 1, clearTimeout() {},
    TavernIsland: { postMessage() {} } };
  w.window = w; vm.createContext(w);
  const scripts = [...html.matchAll(/<script nonce="n0nce">([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length, 'the generated document includes its height reporter');
  for (const match of scripts) vm.runInContext(match[1], w);
  return { w, output, scripts };
}

function expectData(page, expected) {
  assert.deepEqual(copy(page.w.getVariables({ type: 'chat' })), expected);
  assert.deepEqual(copy(page.w.getVariables({ type: 'message', message_id: 0 })), expected);
  assert.deepEqual(copy(page.w.Mvu.getCurrentMvuData()), expected);
}

test('initial story JSON keeps own data fields and markup-like string values', () => {
  const fixture = input.initial;
  const page = open(fixture.html);
  assert.equal(page.scripts.length, 3, 'data strings do not terminate an inline script');
  expectData(page, fixture.value);
  assert.equal(page.w.fixtureLibrary, true);
  vm.runInContext('document.getElementById("output").textContent = getVariables({type:"chat"})["__proto__"]', page.w);
  assert.equal(page.output.textContent, 'initial');
});

test('an existing island receives the complete updated JSON value', async () => {
  const fixture = input.update;
  const page = open(fixture.html);
  const held = page.w.getVariables({ type: 'chat' });
  vm.runInContext(fixture.command, page.w);
  await Promise.resolve(); await Promise.resolve();
  expectData(page, fixture.value);
  assert.equal(held.label, 'ordinary', 'previously returned values stay independent');
  vm.runInContext('document.getElementById("output").textContent = Mvu.getCurrentMvuData()["__proto__"]', page.w);
  assert.equal(page.output.textContent, 'updated');
});

test('ordinary JSON and returned copies keep their existing behavior', async () => {
  const fixture = input.ordinary;
  const page = open(fixture.html);
  expectData(page, fixture.initial);
  const held = page.w.getVariables({ type: 'chat' });
  held.row.note = 'only this copy';
  expectData(page, fixture.initial);
  vm.runInContext(fixture.command, page.w);
  await Promise.resolve(); await Promise.resolve();
  expectData(page, fixture.updated);
  assert.equal(held.label, 'ordinary');
  assert.equal(page.scripts.length, 3);
});

test('script and offline choices still govern the generated document', () => {
  assert.ok(!input.quiet.includes('var dshStory='));
  assert.ok(!input.quiet.includes('fixtureLibrary'));
  assert.ok(input.quiet.includes("script-src 'nonce-n0nce'"));
  assert.ok(input.quiet.includes("script-src-attr 'none'"));
  const quiet = open(input.quiet);
  assert.equal(quiet.w.getVariables, undefined);
  assert.equal(quiet.w.Mvu, undefined);
  assert.equal(quiet.scripts.length, 1);
  assert.ok(input.offline.html.includes("default-src 'none'"));
  assert.ok(input.offline.html.includes("script-src 'unsafe-inline' 'unsafe-eval'"));
  const offline = open(input.offline.html);
  expectData(offline, input.offline.value);
});
