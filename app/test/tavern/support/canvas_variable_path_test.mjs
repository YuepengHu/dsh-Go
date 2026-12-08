import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const page = readFileSync(process.env.DSH_VARIABLE_PATH_PAGE, 'utf8');

function section(start, end) {
  const i = page.indexOf(start);
  const j = page.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, start);
  return page.slice(i, j);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, no) => { resolve = ok; reject = no; });
  return { promise, resolve, reject };
}
const copy = value => JSON.parse(JSON.stringify(value));
const ref = nodeId => ({chatId: 'chat', nodeId});
const turn = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

async function open({publishWrites=false}={}) {
  let ids = ['R','H','A','B','T'];
  let revision = 0;
  const make = k => ({owner:k, [k+'Only']:true, nested:{tip:k}, list:[k]});
  const db = new Map([...ids,'X'].map(k => [k,make(k)]));
  const versions = new Map([...db.keys()].map(k => [k,1]));
  const calls = [], snapshots = [], reads = [];
  const row = {dataset:{node:'A'},isConnected:true,classList:{contains:k=>k==='mes'}};
  const event = {target:{parentNode:row}};
  const msgs = () => ids.map((k,i)=>({messageId:i,ref:ref(k),role:'assistant',message:k,
    data:copy(db.get(k)),swipes:[{ref:ref(k),text:k,data:copy(db.get(k))}]}));
  function entry(k) { return {target:{scope:'message',messageRef:ref(k)},value:copy(db.get(k)),version:'v'+versions.get(k)}; }
  const snap = () => ({messages:msgs(),pathRevision:'r'+revision,lastSeq:1+revision,
    variables:[entry(ids.at(-1))],resourceRefs:{}});
  function locate(t) {
    const i = t.messageId;
    const numbered = i===undefined ? undefined : ids.at(i);
    const named = t.messageRef?.nodeId;
    if (named && !ids.includes(named) || named && i!==undefined && numbered!==named) throw Error('target changed');
    const k = named ?? (i===undefined ? ids.at(-1) : numbered);
    if (!k) throw Error('unknown floor');
    return k;
  }
  let api;
  function changePath(next) {
    const old=ids, base='r'+revision++;
    ids=next;
    const indexChanges={};
    for (let i=0;i<Math.max(old.length,ids.length);i++) if(old[i]!==ids[i]) indexChanges[i]=i<ids.length?ref(ids[i]):null;
    api.deliver({kind:'cache',seq:revision+1,delta:{baseRevision:base,newRevision:'r'+revision,
      removedRefs:old.filter(k=>!ids.includes(k)).map(ref),indexChanges,
      upsertMessages:msgs().filter(m=>old[m.messageId]!==m.ref.nodeId),variables:[]}});
  }
  async function call(method,params={}) {
    calls.push([method,copy(params)]);
    if (method==='snapshot') { const q=deferred();snapshots.push(q);return q.promise; }
    if (method==='deleteChatMessages') {
      changePath(ids.filter((k,i)=>!params.messageIds.includes(i)));return {};
    }
    if (method==='createChatMessages') {
      const next=ids.slice();next.splice(params.insertBefore,0,'X');changePath(next);return {};
    }
    const k=locate(params.target);
    if (method==='getVariables') {
      const q=deferred(), current=entry(k);reads.push({ok:()=>q.resolve(current),no:()=>q.reject(Error('read failed'))});return q.promise;
    }
    assert.equal(method,'replaceVariables');
    if (params.expectedVersion!==undefined && params.expectedVersion!==entry(k).version) throw Error('version conflict');
    db.set(k,copy(params.value));versions.set(k,versions.get(k)+1);if(publishWrites)publish(k);return entry(k);
  }
  // The public helpers and cache consumer from the generated document, with
  // controlled bridge replies and the connected message of an ordinary button.
  const ownerStart=page.indexOf('  function owner(t){');
  const owner=page.slice(ownerStart,page.indexOf('\n',ownerStart));
  const program = [
    'var dsh={},window={event},document={},marks={},activeFront=null,phaseView=null,chat={};',
    'var adoptResources=()=>{},preloadPresets=()=>{},renumber=()=>{},notifyDisplayedMvu=()=>{};',
    section('  var watching=[];', '  var names='),
    section('  var vars={},msgs=[],loading=null;', '  // getChatMessages(range'),
    section('  var renames={', '  // Events (酒馆助手'),
    section('  function floorOf(', '  function getLastMessageId('),
    section('  function callerMessage(){', '  function getIframeName('), owner,
    'return {api:dsh.scripts, current:{',
    section('    getCurrentMvuData:function()', '    // The engine reads'), '}};',
  ].join('\n');
  const state = Function('call','event',program)(call,event);
  api=state.api;
  const ready=api.ready();snapshots.shift().resolve(snap());await ready;
  async function answer() {
    // All the responses represent the current native path, never a later edit.
    while(snapshots.length) snapshots.shift().resolve(snap());
    while(reads.length) reads.shift().ok();
    await turn();
  }
  function remove(i=1) { return api.deleteChatMessages([i]); }
  function insert() { return api.createChatMessages([{role:'user',message:'X'}],{insert_before:1}); }
  function publish(k) {
    const base='r'+revision++;
    api.deliver({kind:'cache',seq:1+revision,delta:{baseRevision:base,newRevision:'r'+revision,
      indexChanges:{},removedRefs:[],upsertMessages:msgs().filter(m=>m.ref.nodeId===k),variables:[]}});
  }
  return {api,current:state.current,db,row,calls,reads,snapshots,remove,insert,answer};
}
const number=id=>({type:'message',message_id:id});

test('a numbered merge uses the current floor and captures the caller input',async()=>{
  const h=await open();const moved=h.remove();
  const change={nested:{new:true},list:['first']};
  const edit=h.api.insertOrAssignVariables(change,number(2));
  change.list[0]='late';change.nested.new=false;
  await h.answer();await edit;await moved;
  assert.deepEqual(h.db.get('B'),{owner:'B',BOnly:true,nested:{tip:'B',new:true},list:['first']});
  assert.equal(h.db.get('A').owner,'A');
});

test('deleting a key absent from the old floor consults the new floor',async()=>{
  const h=await open();const moved=h.remove();
  const edit=h.api.deleteVariable('BOnly',number(2));
  await h.answer();const r=await edit;await moved;
  assert.equal(r.delete_occurred,true);assert.equal(r.variables.owner,'B');
  assert.equal(Object.hasOwn(h.db.get('B'),'BOnly'),false);
});

test('negative selectors keep their meaning across a prepend or deletion',async()=>{
  for(const op of ['insert','remove']){
    const h=await open();const moved=h[op]();
    const edit=h.api.insertVariables({seen:true},number(-2));
    await h.answer();await edit;await moved;
    assert.equal(h.db.get('B').seen,true);
    assert.equal(h.db.get('T').seen,undefined);
    assert.equal(h.db.get('A').seen,undefined);
  }
});

test('after a failed reload, the next delete cannot report a stale no-op',async()=>{
  const h=await open();const moved=h.remove();h.snapshots.shift().reject(Error('snapshot failed'));await moved;
  const edit=h.api.deleteVariable('BOnly',number(2));await h.answer();const r=await edit;
  assert.equal(r.delete_occurred,true);assert.equal(r.variables.owner,'B');
  const retry=h.api.ready();await h.answer();await retry;
  assert.equal(h.api.getVariables(number(2)).owner,'B');
});

test('on a settled path writes and updater calls still start synchronously',async()=>{
  const h=await open();let invoked=0;
  const p=h.api.updateVariablesWith(v=>{invoked++;v.seen=true;return v;},number(2));
  assert.equal(invoked,1);assert.equal(h.api.getVariables(number(2)).seen,true);
  assert.equal(h.reads.length,0);await p;
});

test('overlapping changes never overwrite a newer committed edit with an older read',async()=>{
  const h=await open();const moved=h.remove();
  const old=h.api.insertOrAssignVariables({old:true},number(2));
  // Before the first read returns, a whole-object replacement is accepted.
  const newer=h.api.replaceVariables({owner:'B',newer:true},number(2));
  await newer;
  const observed=Promise.allSettled([old]);await h.answer();await observed;await moved;
  assert.equal(h.db.get('B').newer,true);assert.equal(h.db.get('A').old,undefined);
});

test('if the authoritative read and reload fail, no replacement is committed',async()=>{
  const h=await open();const moved=h.remove();
  const edit=h.api.insertVariables({newKey:1},number(2));
  const checked=assert.rejects(edit);
  while(h.reads.length)h.reads.shift().no();
  while(h.snapshots.length)h.snapshots.shift().reject(Error('snapshot failed'));
  await checked;await moved;
  assert.equal(h.db.get('B').owner,'B');
  assert.equal(h.db.get('B').newKey,undefined);
});

test('a second structural change cannot redirect a numbered merge already in flight',async()=>{
  const h=await open();const first=h.remove(1); // numbered 2 now belongs to B
  const edit=h.api.insertVariables({note:'forB'},number(2));
  const observed=Promise.allSettled([edit]);
  const second=h.remove(1); // remove A: numbered 2 now belongs to T
  await h.answer();await observed;await Promise.all([first,second]);
  assert.equal(h.db.get('T').note,undefined);
  assert.equal(h.db.get('B').owner,'B');
});


for(const phase of ['waiting','failed']){
  test('awaited numbered merge remains visible to the next whole edit on an unchanged floor: '+phase,async()=>{
    const h=await open({publishWrites:true}),moved=h.remove(4),opts=number(2);
    if(phase==='failed'){h.snapshots.shift().reject(Error('snapshot failed'));await moved;}
    const edited=h.api.insertOrAssignVariables({first:1},opts);
    while(h.reads.length)h.reads.shift().ok();
    await edited;const next=h.api.getVariables(opts);
    assert.equal(next.owner,'A');assert.equal(next.first,1);
    await h.api.replaceVariables({...next,second:2},opts);
    assert.equal(h.db.get('A').first,1);assert.equal(h.db.get('A').second,2);
    if(phase==='waiting'){await h.answer();await moved;}
  });
  test('a numbered merge never publishes the new floor into the old button: '+phase,async()=>{
    const h=await open({publishWrites:true}),moved=h.remove(1),opts=number(2);
    if(phase==='failed'){h.snapshots.shift().reject(Error('snapshot failed'));await moved;}
    const edited=h.api.insertOrAssignVariables({onlyB:1},opts);
    while(h.reads.length)h.reads.shift().ok();await edited;
    assert.equal(h.db.get('B').owner,'B');assert.equal(h.db.get('B').onlyB,1);
    const owned=h.current.getCurrentMvuData();assert.equal(owned.owner,'A');assert.equal(owned.onlyB,undefined);
    if(phase==='waiting'){await h.answer();await moved;}
  });
}

test('an updater already running on a settled latest message keeps the original behavior',async()=>{
  const h=await open(),gate=deferred();
  const edit=h.api.updateVariablesWith(async v=>{await gate.promise;v.old=1;return v;},number('latest'));
  const checked=assert.rejects(edit);const moved=h.remove(4);gate.resolve();await checked;
  assert.equal(h.db.get('B').old,undefined);await h.answer();await moved;
});
test('an updater started during a reload reads once and cannot overwrite a later native change',async()=>{
  const h=await open(),moved=h.remove(1),gate=deferred();let count=0;
  const edit=h.api.updateVariablesWith(async v=>{count++;await gate.promise;return {...v,old:1};},number(2));
  const observed=assert.rejects(edit);while(h.reads.length)h.reads.shift().ok();await turn();
  await h.api.replaceVariables({owner:'B',fresh:1},number(2));gate.resolve();
  await observed;assert.equal(count,1);assert.equal(h.db.get('B').fresh,1);await h.answer();await moved;
});

test('a relative edit is also visible to the actual physical owner, without entering its neighbour',async()=>{
  const h=await open({publishWrites:true}),moved=h.remove(4); // the new -2 is A; the old -2 was B
  const edit=h.api.insertOrAssignVariables({first:1},number(-2));while(h.reads.length)h.reads.shift().ok();await edit;
  const own=h.current.getCurrentMvuData();assert.equal(own.owner,'A');assert.equal(own.first,1);
  assert.equal(h.api.getVariables(number(3)).first,undefined);
  await h.current.replaceCurrentMvuData({...own,second:2});
  assert.equal(h.db.get('A').first,1);assert.equal(h.db.get('A').second,2);
  await h.answer();await moved;
});
