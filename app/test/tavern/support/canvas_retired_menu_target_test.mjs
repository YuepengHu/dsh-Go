// The complete generated page owns rendering and menu handling. This small DOM
// fixture supplies the plain elements used below, removal and event propagation;
// touches and delivery of the 550 ms task are controlled, not browser gestures.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
assert.ok(html.includes(tag));
const program = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));

async function canvas() {
  const timers = new Map(), menus = [];
  let timerId = 0, document;
  class Element {
    constructor(tag) {
      this.tag = tag; this.nodeName = tag.toUpperCase(); this.ownerDocument = document;
      this.children = []; this.dataset = {}; this.attrs = {}; this.className = '';
      this.listeners = new Map();
      this.style = { setProperty() {}, getPropertyValue: () => '', getPropertyPriority: () => '' };
      this.classList = { contains: x => this.className.split(' ').includes(x),
        toggle: (x, on) => { const s = new Set(this.className.split(' ').filter(Boolean));
          if (on) s.add(x); else s.delete(x); this.className = [...s].join(' '); } };
    }
    get firstChild() { return this.children[0] || null; }
    get firstElementChild() { return this.firstChild; }
    get lastElementChild() { return this.children.at(-1) || null; }
    get nextElementSibling() { const a = this.parentNode?.children ?? []; return a[a.indexOf(this) + 1] || null; }
    get isConnected() { return this === document || !!this.parentNode?.isConnected; }
    get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; }
    addEventListener(name, fn, options) {
      const capture = options === true || !!options?.capture;
      const list = this.listeners.get(name) || [];
      if (!list.some(x => x.fn === fn && x.capture === capture)) list.push({ fn, capture });
      this.listeners.set(name, list);
    }
    removeEventListener(name, fn, options) {
      const capture = options === true || !!options?.capture;
      this.listeners.set(name, (this.listeners.get(name) || []).filter(x => x.fn !== fn || x.capture !== capture));
    }
    appendChild(e) { return this.insertBefore(e, null); }
    insertBefore(e, at) {
      if (e === at) return e;
      e.remove(); const i = at ? this.children.indexOf(at) : this.children.length;
      assert.ok(i >= 0); this.children.splice(i, 0, e); e.parentNode = this; return e;
    }
    remove() { const a = this.parentNode?.children; if (a) a.splice(a.indexOf(this), 1); this.parentNode = null; }
    replaceChild(n, old) { this.insertBefore(n, old); old.remove(); return old; }
    contains(e) { return e === this || this.children.some(c => c.contains(e)); }
    set innerHTML(value) {
      for (const c of [...this.children]) c.remove(); this.markup = value;
      // These fixtures use only nested div, p and button tags with quoted attrs.
      const stack = [this];
      for (const m of value.matchAll(/<(\/)?(div|p|button)\b([^>]*)>/g)) {
        if (m[1]) { assert.equal(stack.pop().tag, m[2]); continue; }
        const e = new Element(m[2]);
        for (const a of m[3].matchAll(/([\w-]+)="([^"]*)"/g)) e.setAttribute(a[1], a[2]);
        stack.at(-1).appendChild(e); stack.push(e);
      }
      assert.equal(stack.length, 1);
    }
    get innerHTML() { return this.markup || ''; }
    querySelectorAll(selector) {
      const matches = c => selector === c.tag || selector === '.' + c.className ||
        selector === '#' + c.getAttribute('id');
      return this.children.flatMap(c => [...(matches(c) ? [c] : []), ...c.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    getBoundingClientRect() { return { top: 0, bottom: 160, height: 160 }; }
  }
  document = new Element('document');
  document.documentElement = new Element('html'); document.appendChild(document.documentElement);
  document.body = new Element('body'); document.documentElement.appendChild(document.body);
  const chat = new Element('div'); chat.setAttribute('id', 'chat'); document.body.appendChild(chat);
  document.body.scrollHeight = 0;
  document.getElementById = id => document.querySelector('#' + id);
  document.createElement = tag => new Element(tag);
  const entries = [
    { node: 'A', mesid: 0, name: 'A', html: '<div><button id="pressed" type="button">Status</button></div>' },
    { node: 'B', mesid: 1, name: 'B', html: '<div><p id="replacement">Updated</p></div>' },
  ];
  const messages = entries.map(e => ({ messageId: e.mesid, ref: { chatId: 'chat', nodeId: e.node },
    name: e.name, role: 'assistant', message: e.html, data: {}, swipes: [] }));
  const Observer = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  const page = { document, innerHeight: 640, scrollY: 0, scrollTo() {}, getSelection: () => '',
    addEventListener() {}, removeEventListener() {}, requestAnimationFrame() {},
    setTimeout(fn, delay) { timers.set(++timerId, { fn, delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    IntersectionObserver: Observer, MutationObserver: Observer, customElements: { get: () => true },
    getComputedStyle: () => ({ getPropertyValue: () => '', fontSize: '16px', lineHeight: '24px', fontFamily: 'serif' }),
    DshTavern: { postMessage(raw) {
      const call = JSON.parse(raw);
      if (call.type === 'menu') menus.push(call.node);
      if (call.type !== 'call') return;
      assert.equal(call.method, 'snapshot');
      queueMicrotask(() => page.dsh.answer({ id: call.id, ok: true, result: {
        pathRevision: 'r', lastSeq: 1, messages, variables: [], resourceRefs: {},
      } }));
    } },
  };
  page.window = page; vm.runInNewContext(program, page);
  await page.dsh.scripts.ready(); page.dsh.render(entries);
  const pressed = document.getElementById('pressed'), row = chat.children[0];
  assert.ok(pressed?.isConnected); assert.equal(row.dataset.node, 'A');
  const heard = { target: 0, chat: 0 };
  for (const name of ['touchend', 'touchcancel']) {
    pressed.addEventListener(name, () => heard.target++);
    chat.addEventListener(name, () => heard.chat++);
  }
  function touch(name, target = pressed, touches) {
    const point = { identifier: 1, target, clientX: 10, clientY: 10 };
    const event = { target, changedTouches: [point],
      touches: touches ?? (name === 'touchend' || name === 'touchcancel' ? [] : [point]),
      preventDefault() {} };
    const path = []; for (let node = target; node; node = node.parentNode) path.push(node);
    for (const capture of [true, false]) for (const node of capture ? [...path].reverse() : path) {
      for (const h of [...(node.listeners.get(name) || [])]) if (h.capture === capture) h.fn(event);
    }
  }
  const holds = () => [...timers.values()].filter(t => t.delay === 550).length;
  function expire() { for (const [id, t] of [...timers]) if (t.delay === 550 && timers.delete(id)) t.fn(); }
  const captures = () => (document.listeners.get('touchstart') || []).filter(h => h.capture).length;
  return { page, chat, pressed, row, heard, touch, holds, expire, menus, captures };
}

for (const end of ['touchend', 'touchcancel']) {
  test('replacing only the body retires the pressed target before ' + end, async () => {
    const p = await canvas(); p.touch('touchstart'); assert.equal(p.holds(), 1);
    await p.page.renderOneMessage(0, p.page.retrieveDisplayedMessage(0));
    assert.equal(p.row.isConnected, true); assert.equal(p.pressed.isConnected, false);
    assert.ok(p.row.querySelector('#pressed'));
    assert.notEqual(p.row.querySelector('#pressed'), p.pressed);
    p.touch(end); assert.deepEqual(p.heard, { target: 1, chat: 0 });
    assert.equal(p.holds(), 1); p.expire();
    assert.deepEqual(p.menus, []); assert.equal(p.holds(), 0);
  });
}

test('one normal long press still opens its physical row exactly once', async () => {
  const p = await canvas(); p.touch('touchstart'); p.expire(); p.expire();
  assert.deepEqual(p.menus, ['A']); assert.equal(p.holds(), 0);
});

test('ending, cancelling or scrolling a connected press keeps the menu closed', async () => {
  for (const end of ['touchend', 'touchcancel', 'touchmove']) {
    const p = await canvas(); p.touch('touchstart');
    p.touch(end, p.pressed, end === 'touchmove' ? [{ identifier: 1, clientX: 10, clientY: 50 }] : []);
    assert.equal(p.holds(), 0); p.expire(); assert.deepEqual(p.menus, []);
  }
});

test('refreshing a different row does not cancel the live pressed target', async () => {
  const p = await canvas(); p.touch('touchstart'); await p.page.renderOneMessage(1);
  assert.equal(p.pressed.isConnected, true); p.expire();
  assert.deepEqual(p.menus, ['A']); assert.equal(p.holds(), 0);
});


test('a retired press releases its capture before the replacement is long-pressed', async () => {
  const p = await canvas();
  p.touch('touchstart');
  assert.equal(p.holds(), 1); assert.equal(p.captures(), 1);
  await p.page.renderOneMessage(0, p.page.retrieveDisplayedMessage(0));
  assert.equal(p.row.isConnected, true); assert.equal(p.pressed.isConnected, false);
  p.touch('touchcancel');
  assert.deepEqual(p.heard, { target: 1, chat: 0 });
  p.expire();
  assert.deepEqual(p.menus, []);
  assert.equal(p.holds(), 0); assert.equal(p.captures(), 0);

  const replacement = p.row.querySelector('#pressed');
  assert.ok(replacement.isConnected); assert.notEqual(replacement, p.pressed);
  p.touch('touchstart', replacement);
  assert.equal(p.holds(), 1); assert.equal(p.captures(), 1);
  p.expire(); p.expire();
  assert.deepEqual(p.menus, ['A']);
  assert.equal(p.holds(), 0); assert.equal(p.captures(), 0);
});
