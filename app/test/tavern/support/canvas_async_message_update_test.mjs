// Exercise the generated page with the snapshot and write messages used by the host.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const program = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const turn = () => new Promise(resolve => setImmediate(resolve));
const ref = nodeId => ({ chatId: 'chat', nodeId });
const row = (id, nodeId) => ({ messageId: id, ref: ref(nodeId), data: { owner: nodeId } });
const message = message_id => ({ type: 'message', message_id });

async function page(rows, initialValues) {
  const calls = [], chat = { addEventListener() {} };
  const w = { setTimeout: (fn, ms) => setTimeout(fn, ms).unref(), clearTimeout, document: { getElementById: () => chat }, customElements: { get: () => true },
    IntersectionObserver: class {}, DshTavern: { postMessage: raw => calls.push(JSON.parse(raw)) } };
  w.window = w;
  vm.runInNewContext(program, w);
  let seq = 0;
  const writes = () => calls.filter(c => c.method === 'replaceVariables');
  const reply = (call, result) => w.dsh.answer({ id: call.id, ok: true, result: structuredClone(result) });
  const confirm = call => reply(call, { value: call.params.value, version: 'after' });
  const reject = (call, code) => w.dsh.answer({ id: call.id, ok: false, error: { code, message: code } });
  function snapshot(messages, published) {
    assert.equal(calls.at(-1).method, 'snapshot');
    const tail = messages.at(-1);
    const variables = published ?? (tail?.ref ? [{ target: { scope: 'message', messageRef: tail.ref }, value: tail.data }] : []);
    reply(calls.at(-1), { lastSeq: seq, pathRevision: 'r' + seq, messages, variables });
  }
  const ready = w.dsh.scripts.ready();
  snapshot(rows, initialValues);
  await ready;
  async function reload(messages) {
    seq++;
    w.dsh.scripts.deliver({ kind: 'cache', seq, delta: { baseRevision: 'missed', newRevision: 'r' + seq } });
    snapshot(messages);
    await w.dsh.scripts.ready();
  }
  function begin(option) {
    let release, invoked = 0;
    const gate = new Promise(resolve => { release = resolve; });
    const result = w.updateVariablesWith(async value => {
      invoked++;
      await gate;
      value.mark = 'edit';
      return value;
    }, option);
    assert.equal(invoked, 1);
    assert.equal(writes().length, 0);
    return { release, result, invocations: () => invoked };
  }
  return { w, begin, reload, writes, confirm, reject };
}

for (const [name, id, initial, changed] of [
  ['latest after append', 'latest', [row(0, 'A')], [row(0, 'A'), row(1, 'B')]],
  ['number after delete', 1, [row(0, 'X'), row(1, 'A'), row(2, 'B')], [row(0, 'A'), row(1, 'B')]],
]) {
  test(name + ' rejects before an optimistic write reaches the successor', async () => {
    const p = await page(initial);
    const u = p.begin(message(id));
    await p.reload(changed);
    u.release();
    const outcome = assert.rejects(u.result, { code: 'revisionConflict' });
    await turn();
    if (p.writes().length) p.confirm(p.writes()[0]);
    await outcome;
    assert.deepEqual(p.writes(), []);
    assert.deepEqual(structuredClone(p.w.getVariables(message(id))), { owner: 'B' });
    assert.equal(u.invocations(), 1);
  });
}

for (const [name, id, rows, expected] of [
  ['latest', 'latest', [row(0, 'A')], -1],
  ['relative', -2, [row(0, 'A'), row(1, 'C')], -2],
  ['number', 0, [row(0, 'A')], 0],
]) {
  test(name + ' keeps the selector and the stable identity on the same wire write', async () => {
    const p = await page(rows);
    const u = p.begin(message(id));
    if (id === 0) await p.reload([...rows, row(1, 'B')]);
    u.release();
    await turn();
    const [call] = p.writes();
    assert.deepEqual(call.params.target, { scope: 'message', messageId: expected, messageRef: ref('A') });
    assert.deepEqual(call.params.value, { owner: 'A', mark: 'edit' });
    p.confirm(call);
    assert.deepEqual(structuredClone(await u.result), call.params.value);
    assert.equal(u.invocations(), 1);
  });
}

test('a cache arriving before refusal drops the old optimistic value from the new tail', async () => {
  const p = await page([row(0, 'A')]);
  const u = p.begin(message('latest'));
  u.release();
  await turn();
  const [call] = p.writes();
  assert.deepEqual(structuredClone(p.w.getVariables(message('latest'))), { owner: 'A', mark: 'edit' });
  await p.reload([row(0, 'A'), row(1, 'B')]);
  assert.deepEqual(structuredClone(p.w.getVariables(message('latest'))), { owner: 'B' });
  p.reject(call, 'invalidArgument');
  await assert.rejects(u.result, { code: 'invalidArgument' });
  assert.deepEqual(structuredClone(p.w.getVariables(message('latest'))), { owner: 'B' });
});

test('thin snapshots use the published tail identity only for its own row', async () => {
  const historical = { messageId: 0, data: { owner: 'A' } };
  const latest = { messageId: 1, data: { owner: 'B' } };
  const published = [{ target: { scope: 'message', messageRef: ref('B') }, value: latest.data }];
  for (const [id, target] of [[0, {scope:'message',messageId:0}], ['latest', {scope:'message',messageId:-1,messageRef:ref('B')}]]) {
    const p = await page([historical, latest], published);
    const u = p.begin(message(id));
    u.release();
    await turn();
    const [call] = p.writes();
    assert.deepEqual(call.params.target, target);
    p.confirm(call);
    await u.result;
  }
});

test('a still-empty selection delegates its range error to the host', async () => {
  const p = await page([]);
  const u = p.begin(message(9));
  u.release();
  await turn();
  const [call] = p.writes();
  assert.deepEqual(call.params.target, {scope:'message',messageId:9});
  p.reject(call, 'range');
  await assert.rejects(u.result, {code:'range'});
});

test('synchronous message and asynchronous chat updates keep their ordinary targets', async () => {
  const p = await page([row(0, 'A')]);
  const a = p.w.updateVariablesWith(v => ({ ...v, sync: true }), message(0));
  const [first] = p.writes();
  assert.deepEqual(first.params.target, { scope: 'message', messageId: 0 });
  p.confirm(first);
  await a;
  const b = p.w.updateVariablesWith(async v => ({ ...v, local: true }), {type:'chat'});
  await turn();
  const second = p.writes().at(-1);
  assert.deepEqual(second.params.target, { scope: 'chat' });
  p.confirm(second);
  await b;
});
