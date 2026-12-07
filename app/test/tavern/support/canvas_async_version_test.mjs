// Run the page's variable helpers against the JSON boundary used by the host.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const program = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const turn = () => new Promise(resolve => setImmediate(resolve));
const latest = { type: 'message', message_id: 'latest' };
const floor = n => ({ type: 'message', message_id: n });
const row = (id, name, value) => ({ messageId: id, ref: { chatId: 'chat', nodeId: name }, message: name, data: value });
const snapshotOf = (m, version) => ({ target: { scope: 'message', messageRef: m.ref }, version, value: m.data });

async function page(rows, variables) {
  const sent = [], chat = { addEventListener() {} };
  const w = { document: { getElementById: () => chat }, customElements: { get: () => true }, IntersectionObserver: class {},
    setTimeout: (fn, delay) => setTimeout(fn, delay).unref(), clearTimeout, DshTavern: { postMessage: raw => sent.push(JSON.parse(raw)) } };
  w.window = w;
  vm.runInNewContext(program, w);
  const writes = () => sent.filter(c => c.method === 'replaceVariables');
  const answer = (c, r) => w.dsh.answer({id:c.id,ok:true,result:structuredClone(r)});
  const confirm = (c, m, v) => answer(c, {value:c.params.value, target:{scope:'message',messageRef:m.ref}, version:v});
  const ready = w.dsh.scripts.ready();
  answer(sent.at(-1), JSON.parse(JSON.stringify({messages:rows,variables,lastSeq:0,pathRevision:'r'})));
  await ready;
  let seq = 0, revision = 'r';
  function cache(upsertMessages, variables, advance = false, copy = true) {
    const next = advance ? revision + 'x' : revision;
    w.dsh.scripts.deliver({kind:'cache',seq:++seq,delta:{baseRevision:revision,newRevision:next,
      ...(copy?JSON.parse(JSON.stringify({upsertMessages,variables})):{upsertMessages,variables})}});
    revision = next;
  }
  return { w, sent, writes, cache, answer, confirm };
}

const A = row(0, 'a', { count: 1 });
const B = row(0, 'a', { count: 2 });

test('an async update carries the version read before the callback runs, including an ABA', async () => {
  const p = await page([A], [snapshotOf(A, 'opaque-1')]);
  let called = 0, release;
  const gate = new Promise(ok => { release = ok; });
  const edit = p.w.updateVariablesWith(v => {
    called++;
    assert.equal(v.count, 1);
    p.cache([], [snapshotOf(B, 'opaque-2')]);
    return gate.then(() => ({ ...v, touched: true }));
  }, latest);
  assert.equal(called, 1);
  assert.deepEqual(p.sent.map(c => c.method).filter(Boolean), ['snapshot']);
  p.cache([], [snapshotOf(A, 'opaque-3')]);
  release();
  await turn();
  const [write] = p.writes();
  assert.equal(write.params.expectedVersion, 'opaque-1');
  p.w.dsh.answer({ id:write.id, ok:false, error:{code:'revisionConflict',message:'changed'} });
  await assert.rejects(edit, {code:'revisionConflict'});
  assert.equal(called,1);
  assert.deepEqual(p.sent.map(c=>c.method).filter(Boolean), ['snapshot','replaceVariables']);
});

test('an upsert gives no version to a new projection; a fully published object keeps its own token', async () => {
  for (const advance of [false,true]) {
    const p = await page([A], [snapshotOf(A,'v1')]);
    p.w.getVariables(floor(0));
    p.cache([B], [], advance);
    const first = p.w.updateVariablesWith(async v => v, latest);
    await turn();
    const c = p.writes().at(-1);
    assert.equal(c.params.expectedVersion,c.params.value.count===1?'v1':undefined);
    p.confirm(c,B,'v2'); await first;
    p.cache([B], [snapshotOf(B,'v3')], advance);
    const second = p.w.updateVariablesWith(async v => v, floor(0));
    await turn();
    const d = p.writes().at(-1);
    assert.equal(d.params.expectedVersion,'v3');
    p.confirm(d,B,'v3'); await second;
  }
});

test('a late response contributes its own version only when the page uses its value', async () => {
  for (const version of ['v2','stale']) {
    const p = await page([A], [snapshotOf(A,'v1')]);
    const first = p.w.replaceVariables(B.data,latest), c = p.writes()[0];
    p.cache([], [snapshotOf(B,'v2')]);
    p.answer(c,{value:version==='stale'?{count:90}:B.data,target:{scope:'message',messageRef:B.ref},version});await first;
    const second = p.w.updateVariablesWith(async v => v,latest);
    await turn();
    const d = p.writes()[1];
    assert.equal(d.params.expectedVersion,d.params.value.count===2?'v2':'stale');
    p.confirm(d,B,'v2');await second;
  }
});

test('pending writes on this floor suppress a version; an unrelated pending floor does not', async () => {
  for (const pendingFloor of [0,1]) {
    const other = row(1,'b',{count:9});
    const p = await page([A,other], [snapshotOf(other,'tail-v')]);
    const pending = p.w.replaceVariables({local:true},floor(pendingFloor));
    const first = p.writes()[0];
    const update = p.w.updateVariablesWith(async v => ({...v,touched:true}),latest);
    await turn();
    const second = p.writes()[1];
    assert.equal(second.params.expectedVersion,pendingFloor===1?undefined:'tail-v');
    p.confirm(second,other,'new');await update;
    p.confirm(first,pendingFloor===0?A:other,'edit');await pending;
  }
});

test('synchronous edits, unversioned snapshots and other scopes keep their wire shape', async () => {
  for (const [type, version, async] of [['message','v1',false],['message',undefined,true],['chat','v1',true]]) {
    const info = type==='chat'?{target:{scope:'chat'},version,value:{count:1}}:snapshotOf(A,version);
    const p = await page([A], [info]), option = type==='chat'?{type}:latest;
    const edit = p.w.updateVariablesWith(async?(async v=>v):(v=>v),option);
    await turn();
    const [c] = p.writes();
    assert.equal('expectedVersion' in c.params,false);
    p.answer(c,{target:info.target,version:'new',value:c.params.value});await edit;
  }
});

test('a failed updater starts once, propagates its original error, and sends no write', async () => {
  const p = await page([A], [snapshotOf(A,'v1')]);
  for (const returnsPromise of [false,true]) {
    let called = 0;
    const error = new Error('updater failed');
    const result = p.w.updateVariablesWith(() => {
      called++;
      if (returnsPromise) return Promise.reject(error);
      throw error;
    },latest);
    await assert.rejects(result,e=>e===error);
    assert.equal(called,1);
    assert.deepEqual(p.writes(),[]);
  }
});


test('a reused object cannot lend one physical floor a token published for another', async () => {
  const shared = { count: 4 };
  const a = row(0, 'a', shared), b = row(1, 'b', shared);
  const p = await page([a,b], []);
  p.w.getVariables(floor(0));
  p.w.getVariables(floor(1));
  p.cache([], [snapshotOf(a,'same-token'), snapshotOf(b,'same-token')], false, false);
  const update = p.w.updateVariablesWith(async v => v, floor(0));
  await turn();
  const [c] = p.writes();
  assert.equal('expectedVersion' in c.params,false);
  p.confirm(c,a,'other');await update;
});

test('a write started after a certified read cannot discard the original read token', async () => {
  const p = await page([A], [snapshotOf(A,'v1')]);
  let release;
  const gate = new Promise(ok => { release=ok; });
  const edit = p.w.updateVariablesWith(async v => { await gate;return v; }, latest);
  const other = p.w.replaceVariables({count:90},latest);
  release();
  await turn();
  const [first, second] = p.writes();
  assert.equal(second.params.expectedVersion,'v1');
  p.confirm(first,A,'v2');await other;
  p.w.dsh.answer({id:second.id,ok:false,error:{code:'revisionConflict',message:'changed'}});
  await assert.rejects(edit,{code:'revisionConflict'});
});
