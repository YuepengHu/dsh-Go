// Run the generated page. DOM nodes and lifecycle delivery are controlled here;
// frame helpers are installed only through the page's existing openFront API.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_FRONT_EVENT_METHODS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));

function canvas() {
  const sent = [], messages = Array.from({ length: 3 }, (_, id) => ({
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
  async function ready() {
    await host.dsh.scripts.ready();
    host.dsh.render(messages.map(m => ({ node: m.ref.nodeId, mesid: m.messageId, name: 'C', html: 'story' })));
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
  return { host, sent, ready, front };
}

test('saved cleanup methods cannot clear a successor front document', async () => {
  const p = canvas();
  await p.ready();
  const a = p.front(0);
  let calls = 0;
  const listener = () => { calls++; };
  const name = 'S186_CLEANUP';
  const source = a.child.getContext().eventSource;
  const saved = [
    ['clear all', a.child.eventClearAll, []],
    ['clear event', a.child.eventClearEvent, [name]],
    ['clear listener', a.child.eventClearListener, [listener]],
    ['remove listener', a.child.eventRemoveListener, [name, listener]],
    ['eventSource.off', source.off, [name, listener]],
    ['eventSource.removeListener', source.removeListener, [name, listener]],
  ];
  a.child.initializeGlobal('s186Cleanup', saved);
  a.hide();
  const b = p.front(0, a.frame);
  assert.equal(a.frame, b.frame);
  assert.notEqual(a.child.document, b.child.document);
  const retained = await b.child.waitGlobalInitialized('s186Cleanup');
  assert.equal(retained, saved);
  b.child.eventOn(name, listener);
  await p.host.eventEmit(name);
  let expected = 1;
  assert.equal(calls, expected);
  for (const [label, clear, args] of retained) {
    assert.equal(clear(...args), undefined, label);
    await p.host.eventEmit(name);
    assert.equal(calls, ++expected, label + ' must leave B registered');
  }
  b.child.eventClearAll();
  await p.host.eventEmit(name);
  assert.equal(calls, expected, 'B can still clear its own listeners');
  b.child.getContext().eventSource.on(name, listener);
  await p.host.eventEmit(name);
  assert.equal(calls, ++expected, 'B can subscribe again');
  b.child.getContext().eventSource.off(name, listener);
  await p.host.eventEmit(name);
  assert.equal(calls, expected);
  assert.deepEqual(p.sent.filter(x => x.type === 'call').map(x => x.method), ['snapshot']);
});

test('saved registration methods cannot borrow the successor front owner', async () => {
  const p = canvas();
  await p.ready();
  const a = p.front(0);
  const source = a.child.getContext().eventSource;
  const saved = [
    ['eventOn', a.child.eventOn],
    ['eventOnce', a.child.eventOnce],
    ['eventMakeFirst', a.child.eventMakeFirst],
    ['eventMakeLast', a.child.eventMakeLast],
    ['eventSource.on', source.on],
    ['eventSource.once', source.once],
    ['eventSource.makeFirst', source.makeFirst],
    ['eventSource.makeLast', source.makeLast],
  ];
  a.child.initializeGlobal('s186Subscriptions', saved);
  a.hide();
  const b = p.front(0, a.frame);
  const retained = await b.child.waitGlobalInitialized('s186Subscriptions');
  assert.equal(retained, saved);
  const oldCalls = [], stops = [];
  let current = 0;
  b.child.eventOn('S186_REGISTER', () => { current++; });
  for (const [label, subscribe] of retained) {
    const handle = subscribe('S186_REGISTER', () => { oldCalls.push(label); });
    assert.equal(typeof handle.stop, 'function', label + ' keeps its stop handle');
    stops.push(handle);
  }
  await p.host.eventEmit('S186_REGISTER');
  assert.deepEqual(oldCalls, [], 'closed documents cannot register again');
  assert.equal(current, 1);
  for (const handle of stops) handle.stop();
  await p.host.eventEmit('S186_REGISTER');
  assert.equal(current, 2, 'old empty stop handles cannot remove B');
  assert.deepEqual(oldCalls, []);
});

test('emission, non-event reads and an already started async listener keep their behavior', async () => {
  const p = canvas();
  await p.ready();
  const a = p.front(0);
  let release, started = 0, completed = 0;
  const gate = new Promise(resolve => { release = resolve; });
  a.child.eventOn('S186_BEGIN', async () => {
    started++;
    await gate;
    completed++;
  });
  const pending = p.host.eventEmit('S186_BEGIN');
  assert.equal(started, 1);
  a.child.initializeGlobal('s186Unowned', {
    emit: a.child.eventEmit,
    emitNow: a.child.eventEmitAndWait,
    sourceEmit: a.child.getContext().eventSource.emit,
    read: a.child.getVariables,
  });
  a.hide();
  const b = p.front(0, a.frame);
  const saved = await b.child.waitGlobalInitialized('s186Unowned');
  let calls = 0;
  b.child.eventOn('S186_PING', () => { calls++; });
  const emitted = saved.emit('S186_PING');
  assert.equal(typeof emitted.then, 'function');
  await emitted;
  assert.equal(saved.emitNow('S186_PING'), undefined);
  await saved.sourceEmit('S186_PING');
  assert.equal(calls, 3);
  assert.equal(JSON.stringify(saved.read({ type: 'global' })),
    JSON.stringify(p.host.getVariables({ type: 'global' })));
  await assert.rejects(a.child.waitGlobalInitialized('s186Unowned'),
    error => error.code === 'noContext');
  assert.equal(completed, 0);
  release();
  await pending;
  assert.equal(completed, 1, 'closing A does not cancel its already started listener');
  await p.host.eventEmit('S186_PING');
  assert.equal(calls, 4, 'B remains registered after A finishes');
});
