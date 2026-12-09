import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync(process.env.DSH_UNKNOWN_PAGE, 'utf8');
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
function documentFor(execute, loads, changed) {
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
        c.parentNode=this;changed();return c;
      },
      remove(){
        if(this.parentNode)this.parentNode.children.splice(this.parentNode.children.indexOf(this),1);
        this.parentNode=null;changed();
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
  const pending=[], journal=[], loads=[], attempts=[], mutations=new Set();
  const observer=class{observe(){}unobserve(){}disconnect(){}takeRecords(){return[];}};
  let changedQueued=false;
  function changed(){
    if(changedQueued)return;changedQueued=true;
    queueMicrotask(()=>{changedQueued=false;for(const item of [...mutations])item.callback([]);});
  }
  class mutationObserver {
    constructor(callback){this.callback=callback;}
    observe(){mutations.add(this);}
    disconnect(){mutations.delete(this);}
  }
  const w={document:documentFor(code=>{attempts.push(code);try{vm.runInContext(code,w);}catch(error){journal.push(['error',error.message]);}},loads,changed),scrollY:0,innerHeight:700,journal,
    DOMParser:class{parseFromString(text){const d=documentFor(()=>{},[]);d.body.innerHTML=text;return {querySelectorAll:s=>d.body.querySelectorAll(s)};}},
    addEventListener(){},removeEventListener(){},scrollTo(){},requestAnimationFrame(){},cancelAnimationFrame(){},
    setTimeout(){},clearTimeout(){},customElements:{get:()=>true},IntersectionObserver:observer,ResizeObserver:observer,MutationObserver:mutationObserver,
    DshTavern:{postMessage(s){const r=JSON.parse(s);if(r.method==='snapshot')pending.push(r.id);}}};
  w.window=w;vm.createContext(w);vm.runInContext(body,w);
  function entry(node,label,mesid) {
    const js=label==='static'?'<script>journal.push(["local"]);</script>':label==='json'?'<script type="application/json">{"album":[]}</script>':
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
  function reject(code='unavailable') {
    assert.equal(pending.length,1);
    w.dsh.answer({id:pending.shift(),ok:false,error:{code,message:'Read unavailable'}});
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
  return {pending,journal,attempts,draw,answer,cache,initial,reject,redraw:id=>w.renderOneMessage(id),finishExternal,parkRow,nestRow,
    drawFront,removeFront,join:()=>w.dsh.scripts.ready()};
}

test('an uncatalogued row starts once after a failed snapshot recovers',async()=>{
  const p=page();await p.initial();p.draw('C','C card');p.reject();await tick();
  assert.equal(p.attempts.length,0,'failed data cannot start the new row');
  assert.deepEqual(p.pending,[],'failure alone does not poll');
  p.cache('A','C',2,['C']);p.answer('C',2,['C']);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['C card','C']]);
  assert.equal(p.attempts.length,1);
  await p.join();await tick();assert.equal(p.attempts.length,1,'another ready does not repeat initialization');
});

test('a successful snapshot containing only an unselected alternative keeps waiting',async()=>{
  const p=page();await p.initial();p.draw('C','C card');p.reject();await tick();
  p.cache('A','B',2,['B','C']);p.answer('B',2,['B','C']);await tick();
  assert.equal(p.attempts.length,0,'a swipe floor is not selected C data');
  assert.deepEqual(p.pending,[],'missing selected data does not poll');
  p.cache('B','C',3,['B','C']);p.answer('C',3,['B','C']);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['C card','C']]);
  assert.equal(p.attempts.length,1);
});

test('a page without snapshot capability keeps local initialization',async()=>{
  const p=page();await p.initial();p.draw('C','static');p.reject('unsupportedCapability');await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['local']]);
  assert.equal(p.attempts.length,1);assert.deepEqual(p.pending,[]);
});

test('retiring an unavailable row releases later scripts without another read',async()=>{
  const p=page(true);await p.initial();p.draw('C','center','first','last');p.reject();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H']]);
  p.parkRow(1);await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.journal)),[['first','H'],['last','T']]);
  p.cache('A','C',2,['C']);await tick();
  assert.deepEqual(p.pending,[],'no live failed row remains to recover');
  assert.equal(p.attempts.length,2);
});
