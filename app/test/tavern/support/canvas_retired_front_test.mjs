// Run the generated page. DOM nodes and lifecycle delivery are controlled here;
// frame helpers are installed only through the page's existing openFront API.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_RETIRED_FRONT_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const turn = () => new Promise(resolve => setImmediate(resolve));
const identity = JSON.parse(process.env.DSH_RETIRED_FRONT_IDENTITY);

function canvas() {
  const sent = [], delivered = [], messages = Array.from({ length: 3 }, (_, id) => ({
    ref: { chatId: 'chat', nodeId: 'node-' + id }, messageId: id,
    name: 'C', role: 'assistant', message: 'story', data: { count: 0 },
  }));
  let document;
  class Element {
    constructor(tag) {
      this.tag = tag; this.nodeName = tag.toUpperCase(); this.ownerDocument = document;
      this.children = []; this.dataset = {}; this.attrs = {}; this.className = '';
      this.style = { setProperty() {}, getPropertyValue: () => '', getPropertyPriority: () => '' };
      this.classList = { contains: x => this.className.split(' ').includes(x),
        toggle: (x, on) => { const s = new Set(this.className.split(' ').filter(Boolean));
          if (on) s.add(x); else s.delete(x); this.className = [...s].join(' '); } };
    }
    get firstChild() { return this.children[0]; }
    get firstElementChild() { return this.firstChild; }
    get lastElementChild() { return this.children.at(-1); }
    get nextElementSibling() { const a = this.parentNode?.children ?? []; return a[a.indexOf(this) + 1]; }
    get isConnected() { return this === body || !!this.parentNode?.isConnected; }
    get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; }
    addEventListener() {}
    appendChild(e) { e.remove(); this.children.push(e); e.parentNode = this; return e; }
    insertBefore(e) { return this.appendChild(e); }
    remove() { const a = this.parentNode?.children; if (a) a.splice(a.indexOf(this), 1); this.parentNode = null; }
    replaceChild(n, old) { const i = this.children.indexOf(old); old.remove(); n.remove();
      this.children.splice(i, 0, n); n.parentNode = this; }
    contains(e) { return e === this || this.children.some(c => c.contains(e)); }
    set innerHTML(value) { for (const c of [...this.children]) c.remove(); this.markup = value; }
    get innerHTML() { return this.markup || ''; }
    querySelectorAll(selector) {
      const matches = c => selector === c.tag || selector === '.' + c.className ||
        selector === 'iframe[data-dsh-message]' && c.tag === 'iframe' && c.hasAttribute('data-dsh-message');
      return this.children.flatMap(c => [...(matches(c) ? [c] : []), ...c.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }
  const body = new Element('body'), chat = new Element('div'); body.appendChild(chat);
  document = { body, documentElement: new Element('html'),
    getElementById: id => id === 'chat' ? chat : null, querySelectorAll: () => [],
    createElement: tag => new Element(tag) };
  body.scrollHeight = 0;
  const host = { document, setTimeout, clearTimeout, innerHeight: 640, scrollY: 0,
    addEventListener() {}, removeEventListener() {}, scrollTo() {}, requestAnimationFrame() {},
    customElements: { get: () => true },
    IntersectionObserver: class { observe() {} unobserve() {} takeRecords() { return []; } },
    MutationObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ getPropertyValue: () => '', fontSize: '16px', lineHeight: '24px', fontFamily: 'serif' }),
    DshTavern: { postMessage(raw) {
      const call = JSON.parse(raw); sent.push(call);
      if (call.type !== 'call') return;
      const result = call.method === 'snapshot' ? { lastSeq: 0, pathRevision: 'r0', messages, variables: [] } :
        call.method === 'getVariables' ? { target: call.params.target, value: {}, version: '0' } : {};
      queueMicrotask(() => host.dsh.answer({ id: call.id, ok: true, result }));
    } },
  };
  host.window = host; vm.runInNewContext(script, host);
  let seq = 0;
  async function ready() {
    await host.dsh.scripts.ready();
    host.dsh.render(messages.map(m => ({ node: m.ref.nodeId, mesid: m.messageId, name: 'C', html: 'story' })));
  }
  async function emit(kind) {
    if (kind === 'cache') {
      for (const m of messages) m.data = { count: m.data.count + 1 };
      host.dsh.scripts.deliver({ kind: 'cache', seq: ++seq, delta: {
        baseRevision: 'r0', newRevision: 'r0', upsertMessages: JSON.parse(JSON.stringify(messages)),
      } });
    } else {
      const eventId = 'event-' + ++seq; delivered.push(eventId);
      host.dsh.scripts.deliver({ kind: 'lifecycle', namespace: 'tavern',
        name: 'MESSAGE_RECEIVED', eventId, args: [2] });
    }
    await turn(); await turn();
  }
  function front(id, frame = null) {
    const message = chat.children[id], doc = Object.assign(new EventTarget(), {
      readyState: 'loading', head: { insertBefore() {} },
      documentElement: { style: { setProperty() {} } }, body: {},
      querySelectorAll: () => [], createElement: () => ({}),
    });
    if (!frame) {
      frame = new Element('iframe'); frame.setAttribute('data-dsh-message', '0'); frame.dataset.dshMessage = '0';
      message.querySelector('.mes_text').appendChild(frame);
    }
    const events = new EventTarget(), child = { document: doc, frameElement: frame, parent: host,
      addEventListener: events.addEventListener.bind(events) };
    child.window = child; host.dsh.openFront(child);
    return { frame, child, hide: () => events.dispatchEvent(new Event('pagehide')) };
  }
  async function hidden(content) {
    const child = {}; child.window = child; vm.createContext(child);
    child.document = { createElement: () => ({}), head: {
      appendChild(s) { vm.runInContext(s.textContent, child); },
    } };
    const create = document.createElement, append = body.appendChild.bind(body);
    document.createElement = tag => {
      const el = create(tag); if (tag === 'iframe') el.contentWindow = child; return el;
    };
    body.appendChild = el => { append(el); if (el.onload) queueMicrotask(() => el.onload()); return el; };
    host.dsh.setScripts([{ ...identity, name: 'Card', content }]);
    await turn(); await turn();
    const own = sent.filter(call => call.method === 'getVariables').at(-1);
    assert.deepEqual(own.params.target, { scope: 'script', scriptOwner: identity.owner });
    return child;
  }
  return { host, sent, delivered, ready, emit, front, hidden };
}

// Count the handler lists filtered by a public cleanup call, including empty lists.
function cleanupWork(page) {
  return vm.runInContext(`(function(){
    const filter = Array.prototype.filter;
    let lists = 0;
    Array.prototype.filter = function(...args) { lists++; return filter.apply(this, args); };
    try { eventClearListener(function unused() {}); return lists; }
    finally { Array.prototype.filter = filter; }
  })()`, page);
}

function name(kind) { return kind === 'cache' ? 'mag_variable_update_ended' : 'MESSAGE_RECEIVED'; }
function completed(p) {
  assert.equal(p.sent.filter(x => x.type === 'issues').length, 0);
  const acks = p.sent.filter(x => x.type === 'ack');
  assert.deepEqual(acks.map(x => x.eventId).sort(), [...p.delivered].sort());
  for (const ack of acks) assert.equal(ack.status, 'completed');
}
function needsFronts(t, p) {
  assert.equal(typeof p.host.dsh.openFront, 'function', 'the current canvas supplies the frame bridge');
  return true;
}

test('a live page listener removed during dispatch stays in that dispatch snapshot', async () => {
  const p = canvas(), trace = [], second = () => trace.push('second');
  p.host.eventOnce('turn', () => {
    trace.push('first'); p.host.eventRemoveListener('turn', second);
    p.host.eventOn('turn', () => trace.push('replacement')); p.host.eventEmitAndWait('turn');
  });
  p.host.eventOn('turn', second); await p.host.eventEmit('turn');
  assert.deepEqual(trace, ['first', 'replacement', 'second']);
});

test('a normal page error still fails its lifecycle without skipping the next page listener', async () => {
  const p = canvas(); let calls = 0;
  p.host.eventOn('MESSAGE_RECEIVED', () => { throw new Error('display failed'); });
  p.host.eventOn('MESSAGE_RECEIVED', () => { calls++; });
  await p.emit('native');
  assert.equal(calls, 1);
  const acks = p.sent.filter(x => x.type === 'ack');
  assert.deepEqual(acks.map(x => x.eventId), p.delivered);
  const ack = acks[0];
  assert.equal(ack.status, 'failed'); assert.equal(ack.issues.length, 1);
  assert.match(ack.issues[0].message, /display failed/);
});

test('a hidden script keeps its own listener until the script is disabled', async () => {
  const p = canvas(); let page = 0;
  await p.ready();
  const child = await p.hidden("window.seen=[];eventOn('MESSAGE_RECEIVED',()=>seen.push(getScriptId()));");
  p.host.eventOn('MESSAGE_RECEIVED', () => { page++; });
  await p.emit('native'); p.host.dsh.setScripts([]); await p.emit('native');
  assert.deepEqual(Array.from(child.seen), [identity.id]); assert.equal(page, 2); completed(p);
});

test('refreshing a selected front retires its not-yet-started ordinary and once callbacks', async t => {
  if (!needsFronts(t, canvas())) return;
  for (const kind of ['native', 'cache']) for (const same of [false, true]) for (const once of [false, true]) {
    const p = canvas(); await p.ready();
    const a = p.front(0), b = same ? a : p.front(1), live = p.front(2), id = same ? 0 : 1;
    let stale = 0, page = 0, liveCalls = 0;
    a.child.eventOn(name(kind), () => a.child.refreshOneMessage(same ? a.child.getCurrentMessageId() : id));
    (once ? b.child.eventOnce : b.child.eventOn)(name(kind), () => { stale++; b.child.getCurrentMessageId(); });
    live.child.eventOn(name(kind), () => { liveCalls++; assert.equal(live.child.getCurrentMessageId(), 2); });
    p.host.eventOn(name(kind), () => { page++; });
    await p.emit(kind);
    assert.equal(stale, 0, kind + '/' + same + '/' + once);
    assert.equal(page, kind === 'cache' ? 0 : 1); assert.equal(liveCalls, 1);
    assert.equal(b.frame.isConnected, false); completed(p);
  }
});

test('live stop preserves dispatch and already-started async front handlers finish', async t => {
  if (!needsFronts(t, canvas())) return;
  for (const kind of ['native', 'cache']) {
    const p = canvas(); await p.ready(); const a = p.front(0), b = p.front(1); let called = 0;
    let stop;
    a.child.eventOn(name(kind), () => stop.stop());
    stop = b.child.eventOn(name(kind), () => { called++; assert.equal(b.child.getCurrentMessageId(), 1); });
    await p.emit(kind); await p.emit(kind); assert.equal(called, 1); completed(p);

    const q = canvas(); await q.ready(); const row = q.front(0), trace = [];
    let release; const gate = new Promise(ok => { release = ok; });
    row.child.eventOn(name(kind), async () => { trace.push('began'); await gate; trace.push('finished'); });
    row.child.eventOn(name(kind), () => row.child.refreshOneMessage(row.child.getCurrentMessageId()));
    await q.emit(kind); assert.deepEqual(trace, ['began']);
    assert.equal(q.sent.filter(x => x.type === 'ack').length, 0);
    release(); await turn(); await turn(); assert.deepEqual(trace, ['began', 'finished']); completed(q);
  }
});

test('a selected handler keeps its original lifetime when the same connected frame opens a new document', async t => {
  const p = canvas(); if (!needsFronts(t, p)) return;
  await p.ready(); const old = p.front(0); let stale = 0, current = 0;
  const shared = () => { current++; };
  old.child.eventOn('NEXT', shared);
  p.host.eventMakeFirst('MESSAGE_RECEIVED', () => {
    old.hide(); const fresh = p.front(0, old.frame); fresh.child.eventOn('NEXT', shared);
  });
  old.child.eventOn('MESSAGE_RECEIVED', () => { stale++; });
  await p.emit('native'); await p.host.eventEmit('NEXT');
  assert.equal(old.frame.isConnected, true); assert.equal(stale, 0); assert.equal(current, 1); completed(p);
});

test('releasing a front removes its empty buckets and preserves other owners', async () => {
  const p = canvas(); await p.ready(); const trace = [];
  p.host.eventOn('persistent', () => trace.push('page'));
  const baseline = cleanupWork(p.host), a = p.front(0), b = p.front(1);
  a.child.eventOn('only-a', () => assert.fail('a retired front ran'));
  a.child.eventOn('shared', () => assert.fail('a retired shared callback ran'));
  b.child.eventOn('shared', () => trace.push('live'));
  a.hide(); assert.equal(cleanupWork(p.host), baseline + 1);
  await p.host.eventEmit('only-a'); await p.host.eventEmit('shared');
  assert.deepEqual(trace, ['live']);
  b.hide(); assert.equal(cleanupWork(p.host), baseline);
  await p.host.eventEmit('persistent'); assert.deepEqual(trace, ['live', 'page']);
});

test('disabling a hidden script removes its empty buckets and preserves page listeners', async () => {
  const p = canvas(); await p.ready(); let page = 0;
  p.host.eventOn('shared', () => { page++; });
  const baseline = cleanupWork(p.host);
  const child = await p.hidden("window.seen=[];eventOn('only-hidden',()=>seen.push(getScriptId()));" +
    "eventOn('shared',()=>seen.push('shared'));");
  await p.host.eventEmit('only-hidden'); assert.deepEqual(Array.from(child.seen), [identity.id]);
  p.host.dsh.setScripts([]); await turn(); await turn();
  assert.equal(cleanupWork(p.host), baseline);
  await p.host.eventEmit('only-hidden'); await p.host.eventEmit('shared');
  assert.equal(page, 1); assert.deepEqual(Array.from(child.seen), [identity.id]);
});

test('a committed MVU notification consumes its last once listener without an empty bucket', async () => {
  const p = canvas(); await p.ready(); const a = p.front(0), seen = [];
  const baseline = cleanupWork(p.host);
  a.child.eventOnce(name('cache'), next => {
    seen.push([next.count, a.child.getVariables({ type: 'message', message_id: 0 }).count]);
  });
  await p.emit('cache'); assert.deepEqual(seen, [[1, 1]]); assert.equal(cleanupWork(p.host), baseline);
  await p.emit('cache'); assert.deepEqual(seen, [[1, 1]]); completed(p);
});
