import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const turn = () => new Promise(resolve => setImmediate(resolve));
const variable = (scope, value) => ({ target: { scope }, version: 'v' + value, value: { value } });

function openCanvas() {
  const calls = [], chat = { addEventListener() {} };
  const w = vm.createContext({
    document: { getElementById: () => chat }, IntersectionObserver: class {},
    customElements: { get: () => true }, setTimeout, clearTimeout,
    DshTavern: { postMessage: json => calls.push(JSON.parse(json)) },
  });
  w.window = w;
  vm.runInContext(script, w);
  const snapshots = () => calls.filter(message => message.method === 'snapshot');
  function answer(index, seq, variables = [], contextId) {
    const call = snapshots()[index];
    assert.ok(call, 'missing snapshot call ' + index);
    w.dsh.answer({ id: call.id, ok: true, result: { context: contextId && { id: contextId }, messages: [], pathRevision: 'unchanged', lastSeq: seq, variables } });
  }
  function deliver(seq, scope = 'chat', contextId) {
    w.dsh.scripts.deliver({ kind: 'cache', contextId, seq, delta: {
      baseRevision: 'unchanged', newRevision: 'unchanged', variables: [variable(scope, seq)],
    } });
  }
  const value = scope => w.getVariables({ type: scope }).value;
  return { w, calls, snapshots, answer, deliver, value };
}

test('overflow waits for a covering snapshot and replays newer deliveries on an unchanged path', async () => {
  const { w, calls, snapshots, answer, deliver, value } = openCanvas();
  let seen;
  w.eventOn('read', () => { seen = [value('global'), value('chat')]; });
  const ready = w.dsh.scripts.ready();
  deliver(1, 'global');
  for (let seq = 2; seq <= 401; seq++) deliver(seq);
  w.dsh.scripts.deliver({ kind: 'lifecycle', eventId: 'read-after-cache', name: 'read', namespace: 'tavern', args: [] });
  assert.equal(snapshots().length, 1);
  answer(0, 0);
  await turn();
  assert.equal(snapshots().length, 2);
  assert.equal(seen, undefined);
  assert.equal(calls.filter(call => call.type === 'ack').length, 0);
  deliver(402);
  answer(1, 400, [variable('global',1), variable('chat',400)]);
  await ready;
  await turn();
  assert.deepEqual(seen, [1,402]);
  assert.equal(snapshots().length, 2);
  assert.equal(calls.filter(call => call.type === 'ack' && call.status === 'completed').length, 1);
});

test('a current snapshot covers earlier bursts without another native read', async () => {
  const { w, snapshots, answer, value } = openCanvas();
  const ready = w.dsh.scripts.ready();
  const revisited = new Set();
  let replaying = false;
  for (let seq = 1; seq <= 1200; seq++) {
    w.dsh.scripts.deliver({ kind: 'cache', get seq() {
      if (replaying) revisited.add(seq);
      return seq;
    }, delta: { baseRevision: 'unchanged', newRevision: 'unchanged', variables: [variable('chat',seq)] } });
  }
  replaying = true;
  answer(0, 1199, [variable('chat',1199)]);
  await ready;
  assert.equal(value('chat'), 1200);
  assert.ok(revisited.size <= 200, 'revisited ' + revisited.size + ' cache deliveries');
  assert.equal(snapshots().length, 1);
});

test('a failed catch-up read releases ready for retry without losing the missing sequence', async () => {
  const { w, snapshots, answer, deliver, value } = openCanvas();
  const ready = w.dsh.scripts.ready();
  for (let seq = 1; seq <= 201; seq++) deliver(seq);
  answer(0, 0);
  await turn();
  assert.equal(snapshots().length, 2);
  const failed = assert.rejects(ready);
  w.dsh.answer({ id: snapshots()[1].id, ok: false, error: { code: 'failure', message: 'read failed' } });
  await failed;
  const retried = w.dsh.scripts.ready();
  answer(2, 200, [variable('chat',200)]);
  await retried;
  assert.equal(value('chat'), 201);
});

test('a reopened context starts at its own sequence and ignores the closed context’s buffered writes', async () => {
  const { w, snapshots, answer, deliver, value } = openCanvas();
  const failed = assert.rejects(w.dsh.scripts.ready());
  for (let seq = 1; seq <= 201; seq++) deliver(seq, 'chat', 'old');
  w.dsh.answer({ id: snapshots()[0].id, ok: false, error: { code: 'closedContext', message: 'closed' } });
  await failed;
  const ready = w.dsh.scripts.ready();
  answer(1, 0, [variable('chat',777)], 'new');
  await ready;
  assert.equal(value('chat'), 777);
  deliver(1, 'chat', 'new');
  assert.equal(value('chat'), 1);
  assert.equal(snapshots().length, 2);
});

test('a second stale snapshot fails without spinning and permits a later authoritative retry', async () => {
  const { w, snapshots, answer, deliver, value } = openCanvas();
  const outcome = w.dsh.scripts.ready().then(() => 'ready', () => 'failed');
  for (let seq = 1; seq <= 401; seq++) deliver(seq, 'chat', 'current');
  answer(0, 0, [], 'current');
  await turn();
  assert.equal(snapshots().length, 2);
  answer(1, 199, [], 'current');
  assert.equal(await outcome, 'failed');
  assert.equal(snapshots().length, 2);
  const ready = w.dsh.scripts.ready();
  answer(2, 400, [variable('chat',400)], 'current');
  await ready;
  assert.equal(value('chat'), 401);
});

test('a failed repair acknowledges the lifecycle without running a handler on the incomplete cache', async () => {
  const { w, calls, snapshots, answer, deliver, value } = openCanvas();
  const seen = [];
  w.eventOn('read', () => { seen.push(value('chat')); });
  const outcome = w.dsh.scripts.ready().then(() => 'ready', () => 'failed');
  for (let seq = 1; seq <= 201; seq++) deliver(seq, 'chat', 'current');
  w.dsh.scripts.deliver({ kind: 'lifecycle', eventId: 'first', name: 'read', args: [] });
  answer(0, 0, [], 'current');
  await turn();
  w.dsh.answer({ id: snapshots()[1].id, ok: false, error: { code: 'readFailed', message: 'repair failed' } });
  assert.equal(await outcome, 'failed');
  await turn();
  assert.deepEqual(seen, []);
  assert.deepEqual(calls.filter(c => c.type === 'ack').map(c => [c.eventId,c.status]), [['first','failed']]);
  w.dsh.scripts.deliver({ kind: 'lifecycle', eventId: 'second', name: 'read', args: [] });
  assert.equal(snapshots().length, 3);
  answer(2, 201, [variable('chat',201)], 'current');
  await turn();
  assert.deepEqual(seen, [201]);
  assert.deepEqual(calls.filter(c => c.type === 'ack').map(c => [c.eventId,c.status]), [['first','failed'],['second','completed']]);
});

test('a committed message edit reports an incomplete canvas without submitting the mutation again', async () => {
  const { w, calls, snapshots, answer, deliver, value } = openCanvas();
  const ready = w.dsh.scripts.ready().then(() => 'ready', () => 'failed');
  for (let seq = 1; seq <= 201; seq++) deliver(seq, 'chat', 'current');
  const edit = w.setChatMessages([{ message_id: 0, message: 'changed' }]);
  const result = edit.then(() => null, error => error);
  const write = calls.find(call => call.method === 'setChatMessages');
  assert.ok(write);
  w.dsh.answer({ id: write.id, ok: true, result: {} });
  await turn();
  answer(0, 0, [], 'current');
  await turn();
  w.dsh.answer({ id: snapshots()[1].id, ok: false, error: { code: 'readFailed', message: 'repair unavailable' } });
  assert.equal(await ready, 'failed');
  const failure = await result;
  assert.ok(failure);
  assert.equal(failure.committed, true);
  assert.equal(failure.code, 'readFailed');
  const recovered = w.dsh.scripts.ready();
  answer(2, 201, [variable('chat',201)], 'current');
  await recovered;
  assert.equal(value('chat'), 201);
  assert.equal(calls.filter(call => call.method === 'setChatMessages').length, 1);
});

test('a failed replacement snapshot during replay blocks callbacks and preserves the edit receipt', async () => {
  const { w, calls, snapshots, value } = openCanvas();
  const old = { chatId: 'chat', nodeId: 'removed' };
  const seen = [];
  w.eventOn('observe', () => seen.push(value('chat')));
  const observe = eventId => w.dsh.scripts.deliver({ kind: 'lifecycle', eventId, name: 'observe', args: [] });
  const ready = assert.rejects(w.dsh.scripts.ready(), { code: 'readFailed' });
  w.dsh.scripts.deliver({ kind: 'cache', seq: 1, contextId: 'A', delta: {
    baseRevision: 'before', newRevision: 'after', removedRefs: [old],
  } });
  w.dsh.scripts.deliver({ kind: 'cache', seq: 2, contextId: 'A', delta: {
    baseRevision: 'after', newRevision: 'after', variables: [variable('chat',2)],
  } });
  observe('first');
  const edit = w.setChatMessages([{message_id: 0, message: 'changed'}]).then(() => null, error => error);
  const write = calls.find(c => c.method === 'setChatMessages');
  w.dsh.answer({ id: write.id, ok: true, result: {} });
  w.dsh.answer({ id: snapshots()[0].id, ok: true, result: {
    context: {id: 'A'}, pathRevision: 'before', lastSeq: 0, variables: [variable('chat',0)],
    messages: [{ref: { chatId: 'chat', nodeId: 'kept' }, messageId: 0, swipes: []},
      {ref: old, messageId: 1, swipes: []}],
  } });
  await turn();
  assert.equal(snapshots().length, 2);
  assert.deepEqual(seen, []);
  w.dsh.answer({ id: snapshots()[1].id, ok: false, error: { code: 'readFailed', message: 'storage unavailable' } });
  await ready;
  const failure = await edit;
  await turn();
  assert.deepEqual(seen, []);
  assert.ok(failure);
  assert.equal(failure.committed, true);
  assert.equal(failure.code, 'readFailed');
  assert.equal(snapshots().length, 2);
  assert.deepEqual(calls.filter(c => c.type === 'ack').map(c => [c.eventId,c.status]), [['first','failed']]);
  observe('retry');
  assert.equal(snapshots().length, 3);
  w.dsh.answer({ id: snapshots()[2].id, ok: true, result: {
    context: {id: 'A'}, pathRevision: 'after', lastSeq: 1, variables: [variable('chat',0)],
    messages: [{ref: { chatId: 'chat', nodeId: 'kept' }, messageId: 0, swipes: []}],
  } });
  await turn();
  assert.deepEqual(seen, [2]);
  assert.deepEqual(calls.filter(c => c.type === 'ack').map(c => [c.eventId,c.status]), [['first','failed'],['retry','completed']]);
  assert.equal(calls.filter(c => c.method === 'setChatMessages').length, 1);
});

test('a path change without another buffered delivery still needs a replacement snapshot', async () => {
  const { w, calls, snapshots } = openCanvas();
  const removed = { chatId: 'chat', nodeId: 'tail' };
  const first = w.dsh.scripts.ready();
  w.dsh.answer({ id: snapshots()[0].id, ok: true, result: {
    pathRevision: 'before', lastSeq: 0, variables: [],
    messages: [{ref: removed, messageId: 0, message: 'old tail', swipes: []}],
  } });
  await first;
  const seen = [];
  w.eventOn('observe', () => seen.push(w.getChatMessages('0-9').length));
  w.dsh.scripts.deliver({ kind: 'cache', seq: 1, delta: {
    baseRevision: 'before', newRevision: 'after', removedRefs: [removed],
  } });
  const observe = eventId => w.dsh.scripts.deliver({kind: 'lifecycle', eventId, name: 'observe', args: []});
  observe('unavailable');
  w.dsh.answer({ id: snapshots()[1].id, ok: false, error: {code: 'readFailed', message: 'unavailable'} });
  await turn();
  assert.deepEqual(seen, []);
  assert.equal(snapshots().length, 2);
  observe('recovered');
  assert.equal(snapshots().length, 3);
  w.dsh.answer({ id: snapshots()[2].id, ok: true, result: {pathRevision: 'after', lastSeq: 1, variables: [], messages: []} });
  await turn();
  assert.deepEqual(seen, [0]);
  assert.deepEqual(calls.filter(c => c.type === 'ack').map(c => [c.eventId,c.status]), [['unavailable','failed'],['recovered','completed']]);
});

for (const withDelivery of [false, true]) {
  test('an ordinary first snapshot failure preserves startup behavior, buffered variable ' + withDelivery, async () => {
    const { w, calls, snapshots, deliver } = openCanvas();
    let callbacks = 0;
    w.eventOn('observe', () => { callbacks++; });
    const ready = assert.rejects(w.dsh.scripts.ready(), {code: 'readFailed'});
    if (withDelivery) deliver(1);
    w.dsh.scripts.deliver({kind: 'lifecycle', eventId: 'initial', name: 'observe', args: []});
    w.dsh.answer({ id: snapshots()[0].id, ok: false, error: {code: 'readFailed'} });
    await ready;
    await turn();
    assert.equal(callbacks, 1);
    assert.equal(snapshots().length, 1);
    assert.deepEqual(calls.filter(c => c.type === 'ack').map(c => [c.eventId,c.status]), [['initial','completed']]);
  });
}
