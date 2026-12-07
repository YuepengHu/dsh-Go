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
