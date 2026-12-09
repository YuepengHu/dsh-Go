import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const script = html.slice(html.indexOf('>', html.lastIndexOf('<script nonce=')) + 1, html.lastIndexOf('</script></body>'));

function canvas() {
  const requests = [];
  const page = {
    setTimeout, clearTimeout, addEventListener() {},
    document: { getElementById: () => ({ children: [], addEventListener() {} }) },
    customElements: { get: () => true }, IntersectionObserver: class {},
    DshTavern: { postMessage(raw) {
      const call = JSON.parse(raw);
      if (call.type === 'call') {
        assert.equal(call.method, 'snapshot');
        requests.push(call.id);
      }
    } },
  };
  page.window = page;
  vm.runInNewContext(script, page);
  return {
    page, context: page.SillyTavern.getContext(), requests,
    async publish(snapshot) {
      const ready = page.dsh.scripts.ready();
      assert.equal(requests.length, 1);
      page.dsh.answer({ id: requests.shift(), ok: true, result: snapshot });
      await ready;
    },
  };
}

test('the selected chat has an id before its first message', async () => {
  const { context, publish } = canvas();
  assert.equal(context.chatId, undefined);
  await publish({ context: { chatId: 'empty-group' }, messages: [] });
  assert.equal(context.chat.length, 0);
  assert.equal(context.chatId, 'empty-group');
  assert.equal(context.getCurrentChatId(), 'empty-group');
});

test('removing the final message keeps the chat id on the same context object', async () => {
  const { page, context, publish } = canvas();
  const ref = { chatId: 'a', nodeId: 'one' };
  await publish({ pathRevision: 'r1', context: { chatId: 'a' }, messages: [{ ref }] });
  assert.equal(context.chatId, 'a');
  page.dsh.scripts.deliver({ kind: 'cache', seq: 1, delta: { baseRevision: 'r1', newRevision: 'r2', removedRefs: [ref] } });
  await publish({ lastSeq: 1, pathRevision: 'r2', context: { chatId: 'a' }, messages: [] });
  assert.equal(page.SillyTavern.getContext(), context);
  assert.equal(context.chatId, 'a');
});

test('an unbound or older empty snapshot has no id; older messages still supply theirs', async () => {
  for (const [snapshot, expected] of [
    [{ context: { chatId: null }, messages: [] }, undefined],
    [{ messages: [] }, undefined],
    [{ messages: [{ ref: { chatId: 'legacy', nodeId: 'one' } }] }, 'legacy'],
  ]) {
    const { context, publish } = canvas();
    await publish(snapshot);
    assert.equal(context.chatId, expected);
    assert.equal(context.getCurrentChatId(), expected);
  }
});

test('a failed refresh retains the installed chat before the last removal is published', async () => {
  const { page, context, publish, requests } = canvas();
  const ref = { chatId: 'kept', nodeId: 'last' };
  await publish({ lastSeq: 0, pathRevision: 'r1', context: { chatId: 'kept' }, messages: [{ ref }] });
  page.dsh.scripts.deliver({ kind: 'cache', seq: 1, delta: { baseRevision: 'r1', newRevision: 'r2', removedRefs: [ref] } });
  const failed = page.dsh.scripts.ready();
  assert.equal(requests.length, 1);
  page.dsh.answer({ id: requests.shift(), ok: false, error: { code: 'internal', message: 'refresh failed', committed: false } });
  await assert.rejects(failed, /refresh failed/);
  assert.equal(page.SillyTavern.getContext(), context);
  assert.equal(context.chatId, 'kept');
  await publish({ lastSeq: 1, pathRevision: 'r2', context: { chatId: 'kept' }, messages: [] });
  assert.equal(context.chat.length, 0);
  assert.equal(context.chatId, 'kept');
  assert.equal(context.getCurrentChatId(), 'kept');
  assert.equal(requests.length, 0);
  assert.equal(canvas().context.chatId, undefined);
});
