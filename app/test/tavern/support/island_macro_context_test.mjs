import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const fixture = JSON.parse(readFileSync(process.env.DSH_ISLAND_MACRO_CONTEXT, 'utf8'));

test('an existing island follows each captured engine choice, including an older snapshot', async () => {
  const island = { getBoundingClientRect: () => ({ height: 24 }) };
  const w = {
    document: { addEventListener() {}, getElementById: () => island },
    addEventListener() {}, setTimeout: () => 1, clearTimeout() {},
    TavernIsland: { postMessage() {} },
  };
  w.window = w;
  vm.createContext(w);
  const scripts = [...fixture.html.matchAll(/<script nonce="n0nce">([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 2);
  for (const match of scripts) vm.runInContext(match[1], w);
  const savedName = w.SillyTavern.getContext().chat[0].name;
  const read = expected => {
    assert.equal(w.formatAsDisplayedMessage('1.25 1x25', { message_id: 0 }), '<p>' + expected + '</p>');
    assert.equal(w.SillyTavern.getContext().chat[0].name, savedName);
  };
  read(fixture.expected[0]);
  for (let i = 0; i < fixture.updates.length; i++) {
    vm.runInContext(fixture.updates[i], w);
    await Promise.resolve();
    await Promise.resolve();
    read(fixture.expected[i + 1]);
  }
});
