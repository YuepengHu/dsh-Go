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
    classList = {contains: () => false, add() {}, remove() {}};
    get firstChild() { return this.children[0]; }
    get firstElementChild() { return this.firstChild; }
    get lastElementChild() { return this.children.at(-1); }
    get nextElementSibling() { const siblings = this.parentNode.children; return siblings[siblings.indexOf(this) + 1]; }
    getBoundingClientRect() {
      const top = this.dataset.node === 'history' ? -w.scrollY : 4000 - w.scrollY;
      const height = this.dataset.node === 'history' ? 4000 : rowHeight;
      return {top, height, bottom: top + height};
    }
    insertBefore(el, ref) {
      if (el.parentNode) el.remove();
      el.parentNode = this;
      this.children.splice(ref == null ? this.children.length : this.children.indexOf(ref), 0, el);
    }
    addEventListener() {}
    setAttribute(k, v) { this.attrs[k] = v; }
    getAttribute(k) { return this.attrs[k]; }
    appendChild(el) { el.parentNode = this; this.children.push(el); }
    remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; }
    querySelectorAll(sel) {
      return this.children.flatMap(e => [...(sel === '.' + e.className ? [e] : []), ...e.querySelectorAll(sel)]);
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0]; }
  }
  const chat = new Element(), events = new Map();
  let replySize, scrolls = 0;
  const extent = () => chat.children.reduce((sum, e) => sum + (e.dataset.node === 'history' ? 4000 : rowHeight), 0);
  let rowHeight = 48;
  const w = {
    innerHeight: height, _y: 4000 - height, setTimeout, clearTimeout,
    get scrollY() { return this._y = Math.max(0, Math.min(this._y, extent() - this.innerHeight)); },
    set scrollY(value) { this._y = value; },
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
      observe(row) { if (row.dataset?.streaming === '1') replySize = this.fn; }
      disconnect() { if (replySize === this.fn) replySize = null; }
    },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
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
  const history = {node:'history', mesid:0, name:'reader', html:'<p>Earlier account</p>'};
  const answer = {node:'answer', mesid:1, name:'speaker', html:'<p>Short reply continues</p>'};
  w.dsh.render([history]);
  w.dsh.stream('speaker', '<p>Short reply</p>');
  replySize?.();
  return {w, fire, resize, commit: resume => w.dsh.render([history, answer], resume), wrap: height => { rowHeight = height; }, rowGrew: () => replySize?.(), gap: () => extent() - w.innerHeight - w.scrollY, scrolls: () => scrolls,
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

for (const clearFirst of [false, true]) {
  test('a previously scrolled reader keeps their place on commit, clear first = ' + clearFirst, () => {
    const p = setup(410);
    p.w.scrollY -= 350;
    p.fire('scroll');
    const y = p.w.scrollY;
    p.resize(720);
    if (clearFirst) {
      p.w.dsh.stream('', null);
      assert.equal(p.w.scrollY, y - 8); // Removing the draft clamps past the new end.
    }
    p.commit();
    assert.equal(p.w.scrollY, y);
    assert.equal(p.gap(), 40);
    assert.equal(p.listeners(), 0);
  });
}

test('narrowing the layout can wrap a line and growing can clamp directly to the end', () => {
  const p = setup();
  p.wrap(96);
  p.resize(410);
  assert.equal(p.gap(), 0);
  const calls = p.scrolls();
  p.resize(720); // The browser clamps to the new end before the event.
  assert.equal(p.gap(), 0);
  assert.equal(p.scrolls(), calls);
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

test('a reader who returns to the end without a resize notification follows later text', () => {
  const p = setup();
  p.w.scrollY -= 450;
  p.fire('scroll');
  p.resize(410, false);
  p.w.scrollY += p.gap();
  p.fire('scroll');
  p.w.dsh.stream('speaker', '<p>A few more words on the next line</p>');
  p.wrap(96);
  p.rowGrew(); // The old canvas updates synchronously on its next text tick.
  p.w.dsh.stream('speaker', '<p>A few more words on the next line.</p>');
  assert.equal(p.gap(), 0);
});

test('opening up the view does not turn a pending small scroll in history into following', () => {
  const p = setup(410);
  p.w.scrollY -= 350;
  p.fire('scroll');
  p.w.scrollY += 10; // A delayed scroll event, still 340 px from the old end.
  const y = p.w.scrollY;
  p.resize(720);
  p.w.dsh.stream('speaker', '<p>Short reply continues</p>');
  assert.equal(p.w.scrollY, y);
});

test('a later resize retains an explicit return to the bottom after a silent size change', () => {
  const p = setup();
  p.w.scrollY -= 450;
  p.fire('scroll');
  p.resize(410, false);
  p.w.scrollY += p.gap();
  p.fire('scroll');
  p.resize(350);
  assert.equal(p.gap(), 0);
});

for (const action of ['chunk', 'commit']) {
  test('a layout change can precede its resize event and the next ' + action, () => {
    const p = setup(410);
    p.w.scrollY -= 350;
    p.fire('scroll');
    const y = p.w.scrollY;
    p.resize(720, false);
    if (action === 'chunk') p.w.dsh.stream('speaker', '<p>Short reply continues</p>');
    else p.commit();
    p.fire('resize');
    assert.equal(p.w.scrollY, y);
  });
}

test('a reader can move after the draft is removed and before its committed row arrives', () => {
  const p = setup(410);
  p.w.scrollY -= 350;
  p.fire('scroll');
  p.resize(720);
  p.w.dsh.stream('', null);
  p.w.scrollY -= 23;
  p.fire('scroll');
  const y = p.w.scrollY;
  p.commit();
  assert.equal(p.w.scrollY, y);
});

for (const clearFirst of [false, true]) {
  test('a followed reply may settle before its resize event, clear first = ' + clearFirst, () => {
    const p = setup();
    p.resize(410, false);
    if (clearFirst) p.w.dsh.stream('', null);
    p.commit();
    p.fire('resize');
    assert.equal(p.gap(), 0);
    assert.equal(p.listeners(), 0);
  });
}

test('an explicit scroll between a cleared followed preview and its reply wins', () => {
  const p = setup();
  p.resize(410, false);
  p.w.dsh.stream('', null);
  p.w.scrollY -= 130;
  p.fire('scroll');
  const y = p.w.scrollY;
  p.commit();
  p.fire('resize');
  assert.equal(p.w.scrollY, y);
});

test('width-only or visual-only changes and a closed reply do not steer the viewport', () => {
  const p = setup();
  const before = p.scrolls();
  p.w.innerWidth = 520;
  p.fire('resize');
  p.w.visualViewport = {height: 410};
  assert.equal(p.scrolls(), before);
  p.resize(410, false);
  assert.equal(p.gap(), 310);
  p.w.dsh.stream('', null);
  const after = p.scrolls();
  p.fire('resize');
  assert.equal(p.scrolls(), after);
  p.commit();
  assert.equal(p.listeners(), 0);
});

for (const order of ['next before commit', 'commit before next']) {
  for (const movement of ['none', 'read earlier', 'return to end']) {
    test('group preview keeps the reading intent: ' + order + ', ' + movement, () => {
      const p = setup(410);
      p.w.scrollY -= 350;
      p.fire('scroll');
      const reading = p.w.scrollY;
      p.resize(720);
      p.w.dsh.stream('', null);
      assert.equal(p.w.scrollY, reading - 8);
      if (movement !== 'none') {
        p.w.scrollY -= 140;
        p.fire('scroll');
        if (movement === 'return to end') {
          p.w.scrollY += p.gap();
          p.fire('scroll');
        }
      }
      const expected = movement === 'none' ? reading : p.w.scrollY;
      const next = () => {
        p.w.dsh.stream('second member', '<p>Next speaker</p>');
        p.rowGrew();
      };
      if (order === 'next before commit') { next(); p.commit(); }
      else {
        p.commit();
        if (movement !== 'return to end') assert.equal(p.w.scrollY, expected);
        next();
      }
      if (movement === 'return to end' || (order === 'commit before next' && movement === 'none')) assert.equal(p.gap(), 0);
      else assert.equal(p.w.scrollY, expected);
    });
  }
}

for (const movement of ['clamp only', 'read earlier', 'return to bottom']) {
  test('committing after the draft is cleared: ' + movement, () => {
    const p = setup(410);
    p.w.scrollY -= 350;
    p.fire('scroll');
    const reading = p.w.scrollY;
    p.resize(720);
    p.w.dsh.stream('', null);
    const clamped = p.w.scrollY;
    assert.equal(clamped, reading - 8);
    p.fire('scroll'); // The delayed scroll for the clamp has no new position.

    if (movement !== 'clamp only') {
      p.w.scrollY -= 23;
      p.fire('scroll');
      if (movement === 'return to bottom') {
        p.w.scrollY += p.gap();
        p.fire('scroll');
        assert.equal(p.w.scrollY, clamped);
      }
    }
    p.commit();
    if (movement === 'return to bottom') assert.equal(p.gap(), 0);
    else assert.equal(p.w.scrollY, movement === 'clamp only' ? reading : clamped - 23);
  });
}

for (const movement of ['layout only', 'read earlier', 'return to bottom']) {
  for (const rebounds of [false, true]) {
    test('a second clamp before commit: ' + movement + ', viewport rebounds = ' + rebounds, () => {
      const p = setup(410);
      p.w.scrollY -= 350;
      p.fire('scroll');
      const reading = p.w.scrollY;
      p.resize(720);
      p.w.dsh.stream('', null);
      assert.equal(p.w.scrollY, 3280);
      p.resize(740); // Only resize is delivered for the new clamp.
      assert.equal(p.w.scrollY, 3260);
      if (rebounds) p.resize(720);
      const clamped = p.w.scrollY;
      if (movement !== 'layout only') {
        p.w.scrollY -= 23;
        p.fire('scroll');
        if (movement === 'return to bottom') {
          p.w.scrollY += p.gap();
          p.fire('scroll');
        }
      }
      p.commit();
      if (movement === 'return to bottom') assert.equal(p.gap(), 0);
      else assert.equal(p.w.scrollY, movement === 'layout only' ? reading : clamped - 23);
      assert.equal(p.listeners(), 0);
    });
  }
}

for (const returns of [false, true]) {
  test('a reader may choose a new position between two clamps, then return = ' + returns, () => {
    const p = setup(410);
    p.w.scrollY = 3288;
    p.fire('scroll');
    p.resize(720);
    p.w.dsh.stream('', null);
    p.w.scrollY -= 2;
    p.fire('scroll');
    const chosen = p.w.scrollY;
    p.resize(740);
    assert.equal(p.w.scrollY, 3260);
    if (returns) {
      p.w.scrollY -= 20;
      p.fire('scroll');
      p.w.scrollY += p.gap();
      p.fire('scroll');
    }
    p.commit();
    if (returns) assert.equal(p.gap(), 0);
    else assert.equal(p.w.scrollY, chosen);
    assert.equal(p.listeners(), 0);
  });
}

for (const readEarlier of [false, true]) {
  test('a cleared follower waits through a second layout change: read earlier = ' + readEarlier, () => {
    const p = setup();
    p.resize(410, false);
    p.w.dsh.stream('', null);
    assert.equal(p.w.scrollY, 3328);
    p.resize(720);
    assert.equal(p.w.scrollY, 3280);
    if (readEarlier) {
      p.w.scrollY -= 24;
      p.fire('scroll');
    }
    p.commit();
    if (readEarlier) assert.equal(p.w.scrollY, 3256);
    else assert.equal(p.gap(), 0);
    assert.equal(p.listeners(), 0);
  });
}

for (const readEarlier of [false, true]) {
  test('replacing a clamped preview preserves the last reading choice: read earlier = ' + readEarlier, () => {
    const p = setup(410);
    p.w.scrollY = 3288;
    p.fire('scroll');
    p.resize(720);
    p.w.dsh.stream('', null);
    assert.equal(p.w.scrollY, 3280);
    p.w.dsh.stream('second member', '<p>Next speaker</p>');
    const target = readEarlier ? 3278 : 3288;
    if (readEarlier) {
      p.w.scrollY = target;
      p.fire('scroll');
    }
    p.resize(740);
    p.w.dsh.stream('', null);
    assert.equal(p.w.scrollY, 3260);
    p.commit();
    assert.equal(p.w.scrollY, target);
    assert.equal(p.listeners(), 0);
  });
}

test('a follower can choose an earlier line while the final row is still pending', () => {
  const p = setup();
  p.resize(410, false);
  p.w.dsh.stream('', null);
  p.w.scrollY -= 2;
  p.fire('scroll');
  const chosen = p.w.scrollY;
  p.resize(720);
  assert.equal(p.w.scrollY, 3280);
  p.commit();
  assert.equal(p.w.scrollY, chosen);
});

test('a larger viewport clamps a second active draft without changing the original choice', () => {
  const p = setup(410);
  p.w.scrollY = 3288;
  p.fire('scroll');
  p.resize(720);
  p.w.dsh.stream('', null);
  p.w.dsh.stream('second member', '<p>Next speaker</p>');
  p.resize(790);
  assert.equal(p.w.scrollY, 3258);
  p.w.dsh.stream('', null);
  p.resize(720);
  p.commit();
  assert.equal(p.w.scrollY, 3288);
});


test('explicit reading recovery wins over a pending stream clamp until the reader intervenes', () => {
  const p = setup(410);
  p.w.scrollY = 3288;
  p.fire('scroll');
  p.resize(720);
  p.w.dsh.stream('', null);
  assert.equal(p.w.scrollY, 3280);

  // The current render API may restore a row independently of stream intent.
  // Its requested top cannot yet be reached in this short, clamped layout.
  p.commit({node: 'answer', top: 20});
  assert.equal(p.w.scrollY, 3328);
  p.w.dsh.stream('next speaker', '<p>Next reply</p>');
  const restored = p.w.scrollY;
  p.resize(410);
  p.wrap(96);
  p.rowGrew();
  assert.equal(p.w.scrollY, restored, 'pending row recovery blocks both resize and reply following');

  // Real reading input releases the existing height wait. A later explicit
  // scroll remains authoritative even when the preview grows again.
  p.fire('pointerdown');
  p.rowGrew();
  assert.equal(p.gap(), 0);
  p.w.scrollY -= 180;
  p.fire('scroll');
  const chosen = p.w.scrollY;
  p.wrap(144);
  p.rowGrew();
  assert.equal(p.w.scrollY, chosen);
});
