import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync(process.env.DSH_SWIPE_PAGE, 'utf8');
const start = html.indexOf('>', html.lastIndexOf('<script nonce=')) + 1;
const body = html.slice(start, html.lastIndexOf('</script></body>'));
const tick = () => new Promise(done => setImmediate(done));
const ref = nodeId => ({chatId:'chat', nodeId});

function snapshot(node, seq, siblings = ['A','B']) {
  const choices = siblings.map((id, i) => ({ref:ref(id), swipeId:i, text:'Same words', data:{author:id}}));
  return {lastSeq:seq, pathRevision:'r'+seq, variables:[], messages:[{
    messageId:0, ref:ref(node), name:'Writer', role:'assistant', hidden:false, message:'Same words',
    data:{author:node}, swipeId:siblings.indexOf(node), swipes:choices
  }]};
}

// Only the message elements used here. InnerHTML scripts start inert and run
// when the production renderer replaces them with an actual script element.
function documentFor(execute, loads) {
  const root = element('body'), chat = element('div');
  root.appendChild(chat);
  function element(tag) {
    const attrs = new Map();
    const e = {tag, children:[], className:'', dataset:{}, style:{}, textContent:'',
      classList:{contains:c => e.className.split(' ').includes(c), add(){}, remove(){}, toggle(){}},
      setAttribute(k,v){attrs.set(k,String(v));}, getAttribute:k => attrs.get(k) ?? null,
      hasAttribute:k => attrs.has(k), get attributes(){return Array.from(attrs, ([name,value])=>({name,value}));},
      addEventListener(){}, getBoundingClientRect:()=>({top:0,bottom:50,height:50}),
      get firstChild(){return this.children[0] || null;}, get firstElementChild(){return this.firstChild;},
      get lastElementChild(){return this.children.at(-1) || null;},
      get nextElementSibling(){return this.parentNode?.children[this.parentNode.children.indexOf(this)+1] || null;},
      get isConnected(){return this===root || !!this.parentNode?.isConnected;},
      contains(n){return n===this || this.children.some(c=>c.contains(n));},
      appendChild(c){return this.insertBefore(c,null);},
      after(c){this.parentNode.insertBefore(c,this.nextElementSibling);},
      insertBefore(c,at){
        c.remove();this.children.splice(at===null?this.children.length:this.children.indexOf(at),0,c);
        c.parentNode=this;return c;
      },
      remove(){
        if(this.parentNode)this.parentNode.children.splice(this.parentNode.children.indexOf(this),1);
        this.parentNode=null;
      },
      replaceChild(c,old){
        this.insertBefore(c,old);old.remove();
        if(c.tag==='script' && c.isConnected){
          if(c.hasAttribute('src'))loads.push(()=>c.onload());else execute(c.text);
        }
        return old;
      },
      querySelectorAll(s){
        const matches = n => s==='*'?true:s==='template[data-dsh-front]'?n.tag==='template'&&n.hasAttribute('data-dsh-front'):
          s.startsWith('.')?n.classList.contains(s.slice(1)):n.tag===s;
        return this.children.flatMap(c=>[...(matches(c)?[c]:[]),...c.querySelectorAll(s)]);
      },
      querySelector(s){return this.querySelectorAll(s)[0] || null;},
      set innerHTML(value){
        while(this.lastElementChild)this.lastElementChild.remove();
        let parent=this;
        if(value.includes('<section class="mes">')){
          parent=element('section');parent.className='mes';this.appendChild(parent);
        }
        // This fixture only needs an escaped front and ordinary script tags.
        // Template contents are inert until the page chooses to create a front.
        value=value.replace(/<template data-dsh-front>([\s\S]*?)<\/template>/g,(_,text)=>{
          const t=element('template');t.setAttribute('data-dsh-front','');
          t.content={textContent:text.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')};
          parent.appendChild(t);return '';
        });
        for(const match of value.matchAll(/<script(?: (type|src)="([^"]*)")?>([\s\S]*?)<\/script>/g)){
          const s=element('script');if(match[1])s.setAttribute(match[1],match[2]);s.text=match[3];parent.appendChild(s);
        }
      }
    };
    return e;
  }
  return {body:root,createElement:element,getElementById:k=>k==='chat'?chat:null,
    documentElement:root,querySelectorAll:()=>[],addEventListener(){}};
}

function page(mixed = false) {
  const pending=[], journal=[], loads=[], observer=class{observe(){}unobserve(){}disconnect(){}takeRecords(){return[];}};
  const w={document:documentFor(code=>vm.runInContext(code,w),loads),scrollY:0,innerHeight:700,journal,
    DOMParser:class{parseFromString(text){const d=documentFor(()=>{},[]);d.body.innerHTML=text;return {querySelectorAll:s=>d.body.querySelectorAll(s)};}},
    addEventListener(){},removeEventListener(){},scrollTo(){},requestAnimationFrame(){},cancelAnimationFrame(){},
    setTimeout(){},clearTimeout(){},customElements:{get:()=>true},IntersectionObserver:observer,ResizeObserver:observer,
    DshTavern:{postMessage(s){const r=JSON.parse(s);if(r.method==='snapshot')pending.push(r.id);}}};
  w.window=w;vm.createContext(w);vm.runInContext(body,w);
  function entry(node,label,mesid) {
    const js=label==='json'?'<script type="application/json">{"album":[]}</script>':
      label?`<script>journal.push([${JSON.stringify(label)},getChatMessages(getCurrentMessageId())[0].data.author]);</script>`:'';
    const external=label==='slow'?'<script src="ordinary-card.js"></script>':'';
    const content=label==='wrapped'?'<section class="mes">'+js+'</section>':external+js;
    return {mesid,node,name:'Writer',user:false,system:false,html:'Same words'+content};
  }
  function draw(node,label,before,after) {
    const rows=mixed?[entry('H',before,0),entry(node,label,1),entry('T',after,2)]:[entry(node,label,0)];
    w.dsh.render(rows);
  }
  function answer(node,seq,siblings) {
    assert.equal(pending.length,1,'one snapshot request');
    const result=snapshot(node,seq,siblings);
    if(mixed)result.messages=['H',node,'T'].map((id,messageId)=>({
      ...snapshot(id,seq,id===node?siblings:[id]).messages[0],messageId
    }));
    w.dsh.answer({id:pending.shift(),ok:true,result});
  }
  function cache(from,to,seq,siblings) {
    const m=snapshot(to,seq,siblings).messages[0];
    w.dsh.scripts.deliver({kind:'cache',seq,delta:{baseRevision:'r'+(seq-1),newRevision:'r'+seq,
      removedRefs:[ref(from)],indexChanges:{[mixed?1:0]:m.ref},upsertMessages:[{...m,messageId:mixed?1:0}],variables:[]}});
  }
  async function initial() {
    draw('A');const r=w.dsh.scripts.ready();answer('A',1);await r;
  }
  function reject() {
    assert.equal(pending.length,1);
    w.dsh.answer({id:pending.shift(),ok:false,error:{code:'unavailable',message:'Read unavailable'}});
  }
  function finishExternal(){assert.equal(loads.length,1);loads.shift()();}
  function parkRow(id){w.document.body.appendChild(w.document.getElementById('chat').children[id]);}
  function nestRow(from,to){const rows=w.document.getElementById('chat').children;rows[to].appendChild(rows[from]);}
  function drawFront(node){
    w.dsh.render([{...entry(node,null,0),html:'Same words<template data-dsh-front>&lt;script&gt;void 0;&lt;/script&gt;</template>'}]);
  }
  function removeFront(){
    const source=w.document.getElementById('chat').querySelector('template[data-dsh-front]');
    assert.ok(source?.isConnected);source.remove();assert.equal(source.isConnected,false);
  }
  return {pending,journal,draw,answer,cache,initial,reject,redraw:id=>w.renderOneMessage(id),finishExternal,parkRow,nestRow,
    drawFront,removeFront,join:()=>w.dsh.scripts.ready()};
}

test('a newly drawn sibling waits for its selected data and starts once',async()=>{
  const p=page();await p.initial();p.draw('B','B card');await tick();
  assert.deepEqual(Array.from(p.journal),[]);p.answer('B',2);await tick();
  p.draw('B','B card');await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['B card','B']]);
});

test('the latest selection wins when a drawn sibling is retired before the answer',async()=>{
  const p=page();await p.initial();p.draw('B','retired');p.draw('A','current');await tick();
  p.answer('A',3);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['current','A']]);
});

test('another selection in the first answer cannot initialize a still visible sibling',async()=>{
  const p=page();await p.initial();p.draw('B','waiting');p.answer('A',2);await tick();
  assert.deepEqual(Array.from(p.journal),[]);assert.deepEqual(p.pending,[]);
  p.cache('A','B',3);p.answer('B',3);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['waiting','B']]);
});

test('an edit to the already selected row starts without another snapshot',async()=>{
  const p=page();await p.initial();p.draw('A','edit');await tick();
  assert.deepEqual(p.pending,[]);
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['edit','A']]);
});

test('a temporary read failure waits for the next cache delivery without polling',async()=>{
  const p=page();await p.initial();p.draw('B','B card');p.reject();await tick();
  assert.deepEqual(Array.from(p.journal),[]);assert.deepEqual(p.pending,[]);
  p.cache('A','B',2);p.answer('B',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['B card','B']]);
});

test('a cache delivered during a failed read lets the waiting scripts resume in order',async()=>{
  const p=page(true);await p.initial();p.draw('B','center','first','last');await tick();
  p.cache('A','B',2);p.reject();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H']]);
  p.answer('B',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['center','B'],['last','T']]);
});

test('a failed recovery read waits for fresh evidence before trying again',async()=>{
  const p=page();await p.initial();p.draw('B','B card');await tick();
  p.cache('A','B',2);p.reject();await tick();p.reject();await tick();
  assert.deepEqual(p.pending,[]);assert.deepEqual(Array.from(p.journal),[]);
  p.cache('A','B',3);p.answer('B',3);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['B card','B']]);
});

test('a fresh cache after a full pending batch can recover the same waiting sibling',async()=>{
  const p=page();await p.initial();p.draw('B','B card');await tick();
  for(let seq=2;seq<=201;seq++)p.cache('A','B',seq);
  p.reject();await tick();
  p.cache('A','B',202);p.reject();await tick();
  assert.deepEqual(Array.from(p.journal),[]);
  p.answer('B',202);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['B card','B']]);
  assert.deepEqual(p.pending,[]);
});

test('a cache delivery that arrived first and a genuinely new node still work',async()=>{
  const p=page();await p.initial();p.cache('A','B',2);p.draw('B','B card');
  p.answer('B',2);await tick();p.draw('C','C card');p.answer('C',3,['C']);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['B card','B'],['C card','C']]);
});

test('a confirmed earlier row runs while a sibling read is outstanding',async()=>{
  const p=page(true);await p.initial();p.draw('B','center','first','last');await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H']]);
  p.answer('B',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['center','B'],['last','T']]);
});

test('a stale first answer preserves script order across message rows',async()=>{
  const p=page(true);await p.initial();p.draw('B','center','first','last');p.answer('A',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H']]);
  p.cache('A','B',3);p.answer('B',3);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['center','B'],['last','T']]);
});

test('retiring the unresolved sibling lets an already queued later row run',async()=>{
  const p=page(true);await p.initial();p.draw('B','retired','first','last');await tick();
  p.draw('A',null,'first','last');await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
  p.answer('A',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
});

test('redrawing the same pending physical row keeps its place before later scripts',async()=>{
  const p=page(true);await p.initial();p.draw('B','center','first','last');await tick();
  p.redraw(1);await tick();p.answer('B',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['center','B'],['last','T']]);
});

test('an inert data tag on an alternate needs no extra snapshot',async()=>{
  const p=page(true);await p.initial();p.draw('B','json','first','last');await tick();
  assert.deepEqual(p.pending,[]);
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
});

test('an already started ordinary script keeps the original order across a redraw',async()=>{
  const p=page(true);await p.initial();p.draw('A','slow','first','last');await tick();
  p.redraw(1);await tick();p.finishExternal();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
  p.finishExternal();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T'],['slow','A']]);
  assert.deepEqual(p.pending,[]);
});

test('an ordinary row queued behind an external script gains no priority on redraw',async()=>{
  const p=page(true);await p.initial();p.draw('A','middle','slow','last');await tick();
  p.redraw(1);await tick();p.finishExternal();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['slow','H'],['last','T'],['middle','A']]);
  assert.deepEqual(p.pending,[]);
});

test('a decorative nested message class still belongs to the physical reply',async()=>{
  const p=page();await p.initial();p.draw('B','wrapped');await tick();
  p.answer('B',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['wrapped','B']]);
});

test('parking a pending row elsewhere in the document retires its chat turn',async()=>{
  const p=page(true);await p.initial();p.draw('B','retired','first','last');await tick();
  p.parkRow(1);p.draw('A',null,'first','last');await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
  p.answer('A',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
});

test('a sibling parked before an earlier external tag finishes cannot hold the queue',async()=>{
  const p=page(true);await p.initial();p.draw('B','retired','slow','last');await tick();
  p.parkRow(1);p.draw('A',null,'slow','last');await tick();
  p.finishExternal();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['slow','H'],['last','T']]);
  p.answer('A',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['slow','H'],['last','T']]);
});

test('a whole row nested under another host row has retired from the transcript',async()=>{
  const p=page(true);await p.initial();p.draw('B','retired','first','last');await tick();
  p.nestRow(1,2);p.draw('A',null,'first','last');await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
  p.answer('A',2);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
});

test('removing the last waiting front does not retry a failed read',async()=>{
  const p=page();await p.initial();p.drawFront('B');await tick();
  assert.equal(p.pending.length,1,'the unselected dynamic front waits for a snapshot');
  const settled=Promise.allSettled([p.join()]);
  p.cache('A','B',2);p.removeFront();
  p.reject();await tick();
  assert.equal((await settled)[0].status,'rejected','the original caller keeps the failure');
  assert.deepEqual(p.pending,[],'a removed last front cannot trigger recovery');
  p.cache('A','B',3);await tick();
  assert.deepEqual(p.pending,[],'later cache alone does not revive a retired front');
  assert.deepEqual(p.journal,[]);
});
