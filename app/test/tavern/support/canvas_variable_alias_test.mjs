// Exercise the public page helpers with the same JSON boundary as WebView.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const latest = { type: 'message' };
const numbered = id => ({ type: 'message', message_id: id });
const row = (id, name, data = {}) => ({
  messageId: id, ref: { chatId: 'chat', nodeId: name }, message: name, data,
});

async function page(rows, initialVariables) {
  const calls = [];
  const chat = { addEventListener() {} };
  const w = {
    setTimeout, clearTimeout, customElements: { get: () => true }, IntersectionObserver: class {},
    document: { getElementById: () => chat },
    DshTavern: { postMessage(raw) {
      const call = JSON.parse(raw);
      if (call.type === 'call') calls.push(call);
    } },
  };
  w.window = w;
  vm.runInNewContext(script, w);
  const lastCall = () => calls.at(-1);
  const reply = (call, result) => w.dsh.answer({ id: call.id, ok: true, result: structuredClone(result) });
  const confirm = call => reply(call, { value: call.params.value, version: 'v' + call.id });
  const reject = call => w.dsh.answer({ id: call.id, ok: false, error: { code: 'revision_conflict', message: 'changed' } });
  const read = target => structuredClone(w.getVariables(target));

  function snapshot(call, seq, revision, messages, published) {
    const tail = messages.at(-1);
    const variables = published ?? (tail?.ref ? [{
      target: { scope: 'message', messageRef: tail.ref }, value: tail.data, version: 's' + seq,
    }] : []);
    reply(call, { lastSeq: seq, pathRevision: revision, messages, variables });
  }
  async function reload(messages, removedRefs = []) {
    w.dsh.scripts.deliver({ kind: 'cache', seq: 1, delta: {
      baseRevision: 'missed', newRevision: 'next', removedRefs,
    } });
    assert.equal(lastCall().method, 'snapshot');
    snapshot(lastCall(), 1, 'next', messages);
    await w.dsh.scripts.ready();
  }
  const ready = w.dsh.scripts.ready();
  snapshot(lastCall(), 0, 'r', rows, initialVariables);
  await ready;
  return { w, lastCall, confirm, reject, read, reload };
}

for (const explicitFirst of [true, false]) {
  test('two edits of the same tail compose, numbered selector first: ' + explicitFirst, async () => {
    const { w, lastCall, confirm, read } = await page([row(0, 'a', { base: true })]);
    const firstTarget = explicitFirst ? numbered(0) : latest;
    const secondTarget = explicitFirst ? latest : numbered(0);
    const first = w.insertOrAssignVariables({ first: true }, firstTarget);
    const firstCall = lastCall();
    assert.deepEqual(read(secondTarget), { base: true, first: true });

    const second = w.updateVariablesWith(value => ({ ...value, second: true }), secondTarget);
    const secondCall = lastCall();
    const numberedCall = explicitFirst ? firstCall : secondCall;
    const latestCall = explicitFirst ? secondCall : firstCall;
    assert.deepEqual(numberedCall.params.target, { scope: 'message', messageId: 0 });
    assert.deepEqual(latestCall.params.target.messageRef, { chatId: 'chat', nodeId: 'a' });
    assert.deepEqual(secondCall.params.value, { base: true, first: true, second: true });
    confirm(secondCall);
    await second;
    confirm(firstCall);
    await first;
    assert.deepEqual(read(firstTarget), secondCall.params.value);
    assert.deepEqual(read(secondTarget), secondCall.params.value);
  });
}

test('a rejected second write exposes the earlier success; historical floors remain independent', async () => {
  const { w, lastCall, confirm, reject, read } = await page([row(0, 'a', { untouched: true }), row(1, 'b')]);
  const first = w.replaceVariables({ one: true }, latest);
  const firstCall = lastCall();
  const second = w.replaceVariables({ two: true }, numbered(1));
  const secondCall = lastCall();

  confirm(firstCall);
  await first;
  assert.deepEqual(read(numbered(1)), { two: true });
  reject(secondCall);
  await assert.rejects(second);
  assert.deepEqual(read(latest), { one: true });
  assert.deepEqual(read(numbered(1)), { one: true });
  assert.deepEqual(read(numbered(0)), { untouched: true });
});

test('a new tail detaches from an older write that still overlays its numbered floor', async () => {
  const { w, lastCall, confirm, read, reload } = await page([row(0, 'a', { old: true })]);
  const pending = w.replaceVariables({ writing: true }, latest);
  const firstCall = lastCall();
  await reload([row(0, 'a', { published: true }), row(1, 'b', { fresh: true })]);
  assert.deepEqual(read(latest), { fresh: true });
  assert.deepEqual(read(numbered(0)), { writing: true });

  confirm(firstCall);
  assert.deepEqual(structuredClone(await pending), { writing: true });
  assert.deepEqual(read(numbered(0)), { published: true });
  assert.deepEqual(read(latest), { fresh: true });
});

test('empty history does not turn a numbered request into a latest write', async () => {
  const { w, lastCall, read, reject } = await page([]);
  const pending = w.replaceVariables({ invalid: true }, numbered(0));
  const call = lastCall();
  assert.deepEqual(call.params.target, { scope: 'message', messageId: 0 });
  assert.deepEqual(read(latest), {});
  reject(call);
  await assert.rejects(pending);
});

test('missing variable target keeps latest dynamic; missing row identity keeps selectors separate', async () => {
  const { w, lastCall, confirm, read } = await page([row(0, 'a')], []);
  const pending = w.replaceVariables({ editing: true }, latest);
  assert.deepEqual(lastCall().params.target, { scope: 'message' });
  assert.deepEqual(read(numbered(0)), { editing: true });
  confirm(lastCall());
  await pending;

  const unresolved = await page([{ messageId: 0, message: 'legacy', data: {} }], []);
  const numberedWrite = unresolved.w.replaceVariables({ editing: true }, numbered(0));
  assert.deepEqual(unresolved.lastCall().params.target, { scope: 'message', messageId: 0 });
  assert.deepEqual(unresolved.read(latest), {});
  unresolved.confirm(unresolved.lastCall());
  await numberedWrite;
});

test('non-message writes keep the target resolved by the snapshot', async () => {
  const target = { scope: 'chat', chatId: 'chat' };
  const { w, lastCall, confirm } = await page([], [{ target, value: {}, version: 'v' }]);
  const pending = w.replaceVariables({ ok: true }, { type: 'chat' });
  assert.deepEqual(lastCall().params.target, target);
  confirm(lastCall());
  await pending;
});

test('a numbered floor with a pending edit becomes latest when the next floor is removed', async () => {
  const preceding = row(0, 'a', { base: true });
  const following = row(1, 'b', { other: true });
  const { w, lastCall, confirm, read, reload } = await page([preceding, following]);
  const first = w.replaceVariables({ editing: true }, numbered(0));
  const firstCall = lastCall();
  await reload([row(0, 'a', { published: true })], [following.ref]);
  assert.deepEqual(read(latest), { editing: true });

  const second = w.insertOrAssignVariables({ newer: true }, latest);
  const secondCall = lastCall();
  assert.deepEqual(secondCall.params.target.messageRef, preceding.ref);
  assert.deepEqual(secondCall.params.value, { editing: true, newer: true });
  confirm(secondCall);
  await second;
  confirm(firstCall);
  await first;
  assert.deepEqual(read(numbered(0)), secondCall.params.value);
});

for (const newRevision of ['next', 'changed']) {
  test('a committed update to the former tail survives its write reply, revision: ' + newRevision, async () => {
    const { w, lastCall, confirm, read, reload } = await page([row(0, 'a', { original: true })]);
    const first = w.insertOrAssignVariables({ first: true }, latest);
    const firstCall = lastCall();
    const tail = row(1, 'b', { fresh: true });
    await reload([row(0, 'a', { original: true }), tail]);
    const publish = (seq, before, value) => w.dsh.scripts.deliver({
      kind: 'cache', seq, delta: {
        baseRevision: before, newRevision, upsertMessages: [row(0, 'a', value)],
        variables: [{ target: { scope: 'message', messageRef: tail.ref }, value: tail.data, version: 'b' }],
      },
    });

    publish(2, 'next', firstCall.params.value);
    // Another commit may arrive before the older write reply.
    const committed = { ...firstCall.params.value, later: true };
    publish(3, newRevision, committed);
    assert.deepEqual(read(numbered(0)), firstCall.params.value);
    confirm(firstCall);
    assert.deepEqual(structuredClone(await first), firstCall.params.value);
    assert.deepEqual(read(numbered(0)), committed);
    assert.deepEqual(read(latest), tail.data);

    const second = w.insertOrAssignVariables({ second: true }, numbered(0));
    const secondCall = lastCall();
    assert.deepEqual(secondCall.params.value, { ...committed, second: true });
    confirm(secondCall);
    await second;
  });
}

test('preset listeners can read variables published by the same delivery', async () => {
  const { w } = await page([]);
  const stamp = value => ({ target: { scope: 'chat' }, value: { stamp: value }, version: value });
  function publish(seq, id) {
    w.dsh.scripts.deliver({ kind: 'cache', seq, delta: {
      baseRevision: 'r', newRevision: 'r', variables: [stamp(id)],
      resourceRefs: { preset: { version: id, source: { loadedPresetId: id } } },
    } });
  }
  publish(1, 'before');
  const seen = [];
  w.eventOn('OAI_PRESET_CHANGED_AFTER', () => seen.push(w.getVariables({ type: 'chat' }).stamp));
  publish(2, 'after');
  assert.deepEqual(seen, ['after']);
});
