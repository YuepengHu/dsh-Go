import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const page = readFileSync(process.env.DSH_CANVAS_VIEWPORT, 'utf8');
const script = page.match(/<script nonce="[^"]+">([\s\S]*)<\/script><\/body>/)[1];

// The reply and its next four words fit on the same line. Layout viewport
// changes and user scroll delivery are independent of the reply's ResizeObserver.
function setup(height = 720) {
  class Element {
    children = [];
    dataset = {};
    attrs = {};
    classList = {contains: () => false};
    addEventListener() {}
    setAttribute(k, v) { this.attrs[k] = v; }
    getAttribute(k) { return this.attrs[k]; }
    appendChild(el) { el.parentNode = this; this.children.push(el); }
    remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
    querySelectorAll(sel) {
      return this.children.flatMap(e => [...(sel === '.' + e.className ? [e] : []), ...e.querySelectorAll(sel)]);
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0]; }
  }
  const chat = new Element(), events = new Map();
  let replySize, scrolls = 0;
  const extent = () => 4000 + (chat.children.length ? 48 : 0);
  const w = {
    innerHeight: height, scrollY: 4000 - height, setTimeout, clearTimeout,
    document: {
      body: {get scrollHeight() { return extent(); }},
      getElementById(id) { return id === 'chat' ? chat : null; },
      createElement() { return new Element(); },
    },
    scrollTo(x, y) {
      scrolls++;
      this.scrollY = Math.min(typeof x === 'object' ? x.top : y, extent() - this.innerHeight);
    },
    addEventListener(name, fn) {
      if (!events.has(name)) events.set(name, new Set());
      events.get(name).add(fn);
    },
    removeEventListener(name, fn) { events.get(name)?.delete(fn); },
    ResizeObserver: class {
      constructor(fn) { this.fn = fn; }
      observe() { replySize = this.fn; }
      disconnect() { replySize = null; }
    },
    IntersectionObserver: class {},
    customElements: {get: () => true},
  };
  w.window = w;
  vm.runInNewContext(script, w);
  const fire = name => { for (const fn of events.get(name) ?? []) fn(); };
  function resize(next, notify = true) {
    w.innerHeight = next;
    w.scrollY = Math.min(w.scrollY, extent() - next);
    if (notify) fire('resize');
  }
  w.dsh.stream('speaker', '<p>Short reply</p>');
  replySize?.();
  return {w, fire, resize, gap: () => extent() - w.innerHeight - w.scrollY, scrolls: () => scrolls,
    listeners: () => events.get('resize')?.size ?? 0};
}

test('a height loss keeps a followed, unchanged-size reply visible', () => {
  const p = setup();
  assert.equal(p.gap(), 0);
  p.resize(410);
  assert.equal(p.gap(), 0);
  p.w.dsh.stream('speaker', '<p>Short reply continues</p>');
  assert.equal(p.gap(), 0);
  p.resize(720);
  assert.equal(p.gap(), 0);
});

test('opening and closing the keyboard while reading history preserves the reader', () => {
  const p = setup(410);
  p.w.scrollY -= 350;
  p.fire('scroll');
  const y = p.w.scrollY;
  p.resize(720);
  assert.equal(p.gap(), 40);
  p.w.dsh.stream('speaker', '<p>Short reply continues</p>');
  assert.equal(p.w.scrollY, y);
  p.resize(410);
  assert.equal(p.w.scrollY, y);
});

test('a resize cannot reclaim the reader before their scroll event is delivered', () => {
  const p = setup();
  p.w.scrollY -= 450;
  const y = p.w.scrollY;
  p.resize(410);
  assert.equal(p.w.scrollY, y);
  p.fire('scroll');
  p.w.dsh.stream('speaker', '<p>Short reply continues</p>');
  assert.equal(p.w.scrollY, y);
});

test('width-only or visual-only changes and a closed reply do not steer the viewport', () => {
  const p = setup();
  const before = p.scrolls();
  p.fire('resize');
  assert.equal(p.scrolls(), before);
  p.resize(410, false);
  assert.equal(p.gap(), 310);
  p.w.dsh.stream('', null);
  const after = p.scrolls();
  p.fire('resize');
  assert.equal(p.scrolls(), after);
  assert.equal(p.listeners(), 0);
});
