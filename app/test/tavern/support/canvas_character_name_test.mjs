import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const pages = JSON.parse(readFileSync(process.env.DSH_CHARACTER_NAME_PAGES, 'utf8'));
const rules = [
  { findRegex: '/^{{char}}说：(.+)$/', substituteRegex: 1, replaceString: '「$1」' },
  { findRegex: '/署名/g', replaceString: '{{char}}' },
  { findRegex: '/^裁剪 (.+)$/', replaceString: '$1/{{char}}', trimStrings: ['{{char}}'] },
].map(raw => ({ effective: true, raw: { ...raw, placement: [2], markdownOnly: true } }));

async function open(html) {
  const row = { addEventListener() {} };
  const resources = card => ({ regex: { rules }, characterData: { data: card } });
  const w = {
    setTimeout, clearTimeout, addEventListener() {}, IntersectionObserver: class {},
    customElements: { get: () => true }, document: { getElementById: () => row },
    DshTavern: { postMessage(raw) {
      const { method, id } = JSON.parse(raw);
      if (method === 'snapshot') queueMicrotask(() => w.dsh.answer({ id, ok: true, result: {
        lastSeq: 0, pathRevision: 'r', resourceRefs: { regex: { rules } },
        messages: ['甲', '乙'].map((name, messageId) => ({ messageId, name, role: 'assistant', message: '掌柜说：开门' })),
      } }));
    } },
  };
  w.window = w;
  vm.createContext(w);
  const tag = '<script nonce="n0nce">';
  vm.runInContext(html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>')), w);
  await w.dsh.scripts.ready();
  let seq = 0;
  return {
    w, format: value => w.formatAsTavernRegexedString(value, 'ai_output', 'display'),
    update: card => w.dsh.scripts.deliver({ kind: 'cache', seq: ++seq, delta: {
      baseRevision: 'r', newRevision: 'r', resourceRefs: resources(card),
    } }),
  };
}

test('a card nickname expands in display text and regexes without renaming its messages', async () => {
  const { w, format } = await open(pages.direct);
  assert.equal(w.getCurrentCharacterName(), '林晚');
  assert.equal(w.SillyTavern.getContext().name2, '林晚');
  assert.equal(w.substitudeMacros('{{char}}'), '掌柜');
  assert.equal(format('署名'), '掌柜');
  assert.equal(format('掌柜说：开门'), '「开门」');
  assert.equal(format('林晚说：开门'), '林晚说：开门');
  assert.equal(format('裁剪 林晚招呼'), '招呼/掌柜');
  assert.deepEqual(Array.from(w.getChatMessages('0-1'), m => [m.name, m.message]), [
    ['甲', '掌柜说：开门'], ['乙', '掌柜说：开门'],
  ]);
});

test('nickname edits reach this page, including an empty or all-space nickname', async () => {
  const { w, update, format } = await open(pages.direct);
  for (const [nickname, expected] of [['小林', '小林'], ['', '林夕'], ['  ', '  '], [null, '林夕'], [3, '林夕']]) {
    update({ name: '林夕', nickname });
    assert.equal(w.getCurrentCharacterName(), '林夕');
    assert.equal(w.substitudeMacros('{{char}}'), expected);
    assert.equal(format('署名'), expected);
  }
});

test('a group has no current card even when a card resource is delivered', async () => {
  const { w, update, format } = await open(pages.group);
  update({ name: '旁人', nickname: '不应出现' });
  assert.equal(w.getCurrentCharacterName(), null);
  assert.equal(w.SillyTavern.getContext().name2, undefined);
  assert.equal(w.substitudeMacros('{{char}}'), '');
  assert.equal(format('署名'), '');
});
