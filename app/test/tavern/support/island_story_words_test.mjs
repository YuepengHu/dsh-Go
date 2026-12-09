import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const { document: html, updates } = JSON.parse(readFileSync(process.env.DSH_ISLAND_WORDS, 'utf8'));

function openIsland() {
  const timers = [], reports = [];
  const page = vm.createContext({
    document: {
      addEventListener() {},
      getElementById() { return { getBoundingClientRect: () => ({ height: 48 }) }; },
    },
    TavernIsland: { postMessage(value) { reports.push(value); } },
    addEventListener() {},
    setTimeout(fn) { timers.push(fn); },
  });
  page.window = page;
  for (const match of html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)) {
    vm.runInContext(match[1], page);
  }
  for (const timer of timers) timer();
  assert.equal(reports.length, 1);
  return { page, height: reports[0] };
}

if (process.argv.includes('--height')) {
  process.stdout.write(openIsland().height);
} else test('island story updates can skip a delivery and restore the original tail', () => {
  for (const update of updates) assert.ok(Buffer.byteLength(update) < 2000, 'unchanged text stays in the document');
  const { page } = openIsland();
  const initial = page.SillyTavern.getContext().chat.map(row => row.mes);
  function read(turn, tail) {
    assert.equal(page.getVariables({ type: 'chat' }).turn, turn);
    const rows = page.getChatMessages('0-2', { include_swipes: true });
    const chat = page.SillyTavern.getContext().chat;
    for (let i = 0; i < rows.length; i++) {
      const text = i === 2 ? tail : initial[i];
      assert.equal(rows[i].message, text);
      assert.equal(rows[i].swipes[0], text);
      assert.equal(chat[i].mes, text);
    }
    assert.equal(rows.length, 3);
  }
  read(0, initial[2]);
  vm.runInContext(updates[1], page);
  read(2, 'edited');
  vm.runInContext(updates[2], page);
  read(3, initial[2]);
  vm.runInContext(updates[0], page);
  read(1, initial[2]);
});
