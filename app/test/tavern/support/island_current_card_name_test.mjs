import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const input = JSON.parse(fs.readFileSync(process.env.DSH_ISLAND_CARD_NAME_INPUT, 'utf8'));
const turn = () => new Promise(resolve => setImmediate(resolve));

function start() {
  const root = {getBoundingClientRect: () => ({height: 48})};
  const document = {getElementById: () => root, addEventListener() {}};
  const page = vm.createContext({document, setTimeout: () => 0, addEventListener() {}});
  page.window = page;
  const scripts = [...input.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 2, 'story helper and height script must both be present');
  for (const script of scripts) vm.runInContext(script[1], page);
  assert.equal(page.dshIslandPage, 7);
  assert.equal(typeof page.formatAsDisplayedMessage, 'function');
  return page;
}

function update(page, name) {
  vm.runInContext(input.commands[name], page);
}

function history(page, context) {
  assert.equal(context.chat[0].name, 'Saved');
  assert.equal(context.chat[0].mes, 'Saved words');
  assert.equal(page.getChatMessages(0)[0].name, 'Saved');
  assert.equal(page.getChatMessages(0)[0].message, 'Saved words');
  assert.equal(page.formatAsDisplayedMessage('{{char}}', {message_id: 0}), '<p>Saved</p>');
}

test('the public context reads the captured current card while saved words keep their author', () => {
  const page = start(), context = page.SillyTavern.getContext();
  assert.equal(context.name2, 'Current');
  assert.equal(context.characterId, 'hero');
  assert.equal(context.name1, 'User');
  assert.equal(context.chatId, 'chat');
  history(page, context);
});

test('a retained context sees a rename through the actual guarded story command', () => {
  const page = start(), context = page.SillyTavern.getContext();
  update(page, 'rename');
  assert.equal(page.SillyTavern.getContext(), context);
  assert.equal(context.name2, 'New </script> "角色"');
  history(page, context);
});

test('an explicitly empty current name does not resurrect the saved name', () => {
  const page = start(), context = page.SillyTavern.getContext();
  update(page, 'empty');
  assert.equal(context.name2, undefined);
  history(page, context);
  update(page, 'missing');
  assert.equal(context.name2, 'Saved');
  history(page, context);
});

test('an equal or absent card name keeps the compact historical wire shape', () => {
  assert.equal(Object.hasOwn(input.stories.same, 'cardName'), false);
  assert.equal(Object.hasOwn(input.stories.missing, 'cardName'), false);
  const page = start(), context = page.SillyTavern.getContext();
  update(page, 'same');
  assert.equal(context.name2, 'Saved');
  history(page, context);
  update(page, 'missing');
  assert.equal(context.name2, 'Saved');
});

test('name changes do not fabricate MVU events and a real data change still notifies', async () => {
  const page = start(), seen = [];
  page.eventOn(page.Mvu.events.VARIABLE_UPDATE_STARTED, (after, before) => seen.push(['start', after.score, before.score]));
  page.eventOn(page.Mvu.events.VARIABLE_UPDATE_ENDED, (after, before) => seen.push(['end', after.score, before.score]));
  for (const name of ['rename', 'empty', 'missing', 'same']) update(page, name);
  await turn();
  assert.deepEqual(seen, []);
  update(page, 'dataChanged');
  await turn();
  assert.deepEqual(seen, [['start', 8, 7], ['end', 8, 7]]);
  assert.equal(page.getVariables({type: 'message', message_id: 0}).score, 8);
  history(page, page.SillyTavern.getContext());
});

test('an old page command cannot replace the current context', () => {
  const page = start(), context = page.SillyTavern.getContext(), before = context.name2;
  let calls = 0;
  const original = page.dshStoryUpdate;
  page.dshStoryUpdate = next => { calls++; return original(next); };
  update(page, 'stale');
  assert.equal(calls, 0);
  assert.equal(context.name2, before);
  history(page, context);
});
