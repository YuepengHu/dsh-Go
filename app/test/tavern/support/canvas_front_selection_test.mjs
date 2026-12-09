import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync(process.env.DSH_FRONT_SELECTION_PAGE, 'utf8');
const begin = html.indexOf('>', html.lastIndexOf('<script nonce=')) + 1;
const code = html.slice(begin, html.lastIndexOf('</script></body>'));
const tick = () => new Promise(resolve => setImmediate(resolve));
const ref = nodeId => ({chatId: 'chat', nodeId});
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const script = '<script>window.cardStarted = true;</script>';
const handlerCards = [
  {html: '<html><head></head><body><svg/onload="window.started=1"></svg></body></html>', tag: 'svg', attributes: {onload: 'window.started=1'}},
  {html: '<html><head></head><body><div title="x"onclick="window.started=1"></div></body></html>', tag: 'div', attributes: {title: 'x', onclick: 'window.started=1'}},
];

function message(node, messageId) {
  const siblings = node === 'A' || node === 'B' ? ['A', 'B'] : [node];
  return {messageId, ref: ref(node), name: 'Speaker', role: 'assistant', message: 'Same words',
    data: {owner: node}, swipeId: siblings.indexOf(node), swipes: siblings.map((id, i) => ({
      ref: ref(id), swipeId: i, text: 'Same words', data: {owner: id},
    }))};
}

// The fixture implements only the elements in these cards. It does not execute
// iframe scripts or emulate browser loading; the production factory's creation,
// source/index and connection are observable separately from child execution.
function documentFor(created) {
  let document;
  function element(tag) {
    const attrs = new Map();
    const e = {tag, localName: tag, children: [], dataset: {}, style: {}, className: '', textContent: '',
      classList: {contains: name => e.className.split(' ').includes(name), toggle() {}, add() {}, remove() {}},
      setAttribute(name, value) {attrs.set(name, String(value));},
      getAttribute: name => attrs.get(name) ?? null,
      hasAttribute: name => attrs.has(name),
      get attributes() {return Array.from(attrs, ([name, value]) => ({name, value}));},
      addEventListener() {}, removeEventListener() {},
      get ownerDocument() {return document;},
      get parentElement() {return this.parentNode;},
      get firstChild() {return this.children[0] || null;},
      get firstElementChild() {return this.firstChild;},
      get lastElementChild() {return this.children.at(-1) || null;},
      get nextElementSibling() {return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null;},
      get isConnected() {return this === document?.documentElement || !!this.parentNode?.isConnected;},
      getBoundingClientRect: () => ({top: 0, bottom: 160, height: 160}),
      contains(n) {return n === this || this.children.some(c => c.contains(n));},
      appendChild(c) {return this.insertBefore(c, null);},
      after(c) {this.parentNode.insertBefore(c, this.nextElementSibling);},
      insertBefore(c, at) {
        c.remove(); this.children.splice(at === null ? this.children.length : this.children.indexOf(at), 0, c);
        c.parentNode = this; return c;
      },
      replaceChild(c, old) {this.insertBefore(c, old); old.remove(); return old;},
      remove() {
        if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
        this.parentNode = null;
      },
      querySelectorAll(selector) {
        const matches = n => selector === '*' ||
          (selector === 'template[data-dsh-front]' ? n.tag === 'template' && n.hasAttribute('data-dsh-front') :
          selector === 'iframe[data-dsh-message]' ? n.tag === 'iframe' && n.dataset.dshMessage !== undefined :
          selector.startsWith('.') ? n.classList.contains(selector.slice(1)) : n.tag === selector);
        return this.children.flatMap(c => [...(matches(c) ? [c] : []), ...c.querySelectorAll(selector)]);
      },
      querySelector(selector) {return this.querySelectorAll(selector)[0] || null;},
      set innerHTML(value) {
        while (this.lastElementChild) this.lastElementChild.remove();
        this.textContent = value;
        const remaining = value.replace(/<template data-dsh-front>([\s\S]*?)<\/template>/g, (_, text) => {
          const source = element('template'); source.setAttribute('data-dsh-front', '');
          source.content = {textContent: text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')};
          this.appendChild(source); return '';
        });
        for (const match of remaining.matchAll(/<script(?: type="([^"]*)")?>([\s\S]*?)<\/script>/g)) {
          const s = element('script'); if (match[1]) s.setAttribute('type', match[1]);
          s.textContent = match[2]; this.appendChild(s);
        }
      },
      get outerHTML() {
        return '<' + tag + '>' + (this.children.length ? this.children.map(c => c.outerHTML).join('') : this.textContent) + '</' + tag + '>';
      },
    };
    if (tag === 'iframe') created.push(e);
    return e;
  }
  const root = element('html'), head = element('head'), body = element('body'), chat = element('div');
  root.appendChild(head); root.appendChild(body); body.appendChild(chat);
  document = {documentElement: root, head, body, createElement: element,
    getElementById: id => id === 'chat' ? chat : null, addEventListener() {}, removeEventListener() {},
    querySelectorAll: selector => root.querySelectorAll(selector)};
  return document;
}

function page() {
  const created = [], pending = [], animations = [], observers = [], parsed = [];
  class IntersectionObserver {
    constructor(callback, options) {this.callback = callback; this.options = options; this.targets = new Set(); observers.push(this);}
    observe(target) {this.targets.add(target);}
    unobserve(target) {this.targets.delete(target);}
    takeRecords() {return [];}
  }
  const document = documentFor(created);
  const w = {document, innerHeight: 700, scrollY: 0,
    DOMParser: class {parseFromString(text) {
      parsed.push(text); const d = documentFor([]); d.body.innerHTML = text;
      // These two exact inputs have verified HTML-parser results. Record only
      // the needed element/attributes, without adding another HTML parser here.
      const card = handlerCards.find(item => item.html === text);
      if (card) {
        const element = d.createElement(card.tag);
        for (const [name, value] of Object.entries(card.attributes)) element.setAttribute(name, value);
        d.body.appendChild(element);
      }
      return d;
    }},
    IntersectionObserver, ResizeObserver: class {observe() {} disconnect() {}},
    addEventListener() {}, removeEventListener() {}, scrollTo() {}, setTimeout() {}, clearTimeout() {},
    requestAnimationFrame: callback => animations.push(callback), cancelAnimationFrame() {}, customElements: {get: () => true},
    DshTavern: {postMessage(raw) {
      const request = JSON.parse(raw);
      if (request.method === 'snapshot') pending.push(request.id);
    }}};
  w.window = w; vm.createContext(w); vm.runInContext(code, w);
  let selected = ['B'], seq = 1;
  function flush() {while (animations.length) animations.shift()(0);}
  function answer() {
    assert.equal(pending.length, 1, 'one actual snapshot request');
    w.dsh.answer({id: pending.shift(), ok: true, result: {
      lastSeq: seq, pathRevision: 'r' + seq, variables: [], messages: selected.map(message),
    }});
  }
  function draw(nodes = selected, contents = [script]) {
    w.dsh.render(nodes.map((node, mesid) => ({node, mesid, name: 'Speaker', html:
      contents.map(text => '<template data-dsh-front>' + escape(text) + '</template>').join('')})));
  }
  async function start(nodes = ['B'], contents = [script]) {
    selected = nodes; draw(nodes, contents);
    const ready = w.dsh.scripts.ready(); answer(); await ready; await tick(); flush();
  }
  async function select(node) {
    const from = selected[0]; selected = [node, ...selected.slice(1)]; seq++;
    w.dsh.scripts.deliver({kind: 'cache', seq, delta: {
      baseRevision: 'r' + (seq - 1), newRevision: 'r' + seq, removedRefs: [ref(from)],
      indexChanges: {0: ref(node)}, upsertMessages: [message(node, 0)], variables: [],
    }});
    const ready = w.dsh.scripts.ready(); answer(); await ready; await tick(); flush();
  }
  const chat = document.getElementById('chat');
  function frontObserver() {return observers.find(o => o.options?.rootMargin === '160px 0px');}
  function visible(slots) {
    const observer = frontObserver(); assert.ok(observer);
    observer.callback(slots.map(target => ({target, isIntersecting: true}))); flush();
  }
  return {w, created, pending, parsed, chat, start, select, draw, visible, flush, frontObserver,
    row: () => chat.firstElementChild, slots: () => chat.firstElementChild._dshSlots};
}

test('a cold front cannot start after its physical sibling loses selection', async () => {
  const observed = [];
  for (const content of [script, ...handlerCards.map(card => card.html)]) {
    const p = page(); await p.start(['B'], [content]);
    const row = p.row(), source = row.querySelector('template[data-dsh-front]'), slot = p.slots()[0];
    assert.equal(p.created.length, 0);
    await p.select('A');
    assert.equal(p.row(), row); assert.ok(source.isConnected && slot.isConnected);
    assert.equal(p.w.getChatMessages(0)[0].data.owner, 'A');
    p.visible([slot]);
    observed.push({created: p.created.length, frame: Boolean(slot.querySelector('iframe'))});
    assert.equal(p.pending.length, 0);
  }
  assert.deepEqual(observed, Array.from({length: 3}, () => ({created: 0, frame: false})),
    'neither scripts nor parsed inline handlers may initialize against selected A data');
});

test('reselection wakes the same cold slot without another intersection event', async () => {
  const p = page(); await p.start(['B'], ['<p>Static</p>', script]);
  const slots = [...p.slots()], source = p.row().querySelectorAll('template[data-dsh-front]')[1];
  await p.select('A'); p.visible(slots);
  assert.equal(p.created.length, 1, 'static display remains available');
  assert.equal(Boolean(slots[1].querySelector('iframe')), false);
  await p.select('B');
  assert.equal(p.slots()[1], slots[1]); assert.ok(source.isConnected);
  assert.equal(p.created.length, 2); assert.equal(slots[1].querySelector('iframe').dataset.dshMessage, '1');
  const frame = slots[1].querySelector('iframe');
  await p.select('A');
  assert.equal(slots[1].querySelector('iframe'), frame, 'an already running frame keeps its existing policy');
  assert.equal(p.created.length, 2); assert.equal(p.pending.length, 0);
});

test('an excluded cold front does not use one of the eight visible frame places', async () => {
  const p = page(); await p.start(['B', ...Array.from({length: 8}, (_, i) => 'C' + i)]);
  const rows = [...p.chat.children], slots = rows.map(row => row._dshSlots[0]);
  const source = rows[0].querySelector('template[data-dsh-front]');
  const staticText = '<script type="application/json">{"waiting":"B"}</script>';
  const dynamicText = '<script>window.coldB = true;</script>';
  source.content.textContent = staticText;
  // All slots intersect; the still-cold B source initially ranks ninth.
  slots[0].getBoundingClientRect = () => ({top: 600, bottom: 760, height: 160});
  slots.slice(1).forEach((slot, i) => {
    slot.getBoundingClientRect = () => ({top: 200 + 30 * i, bottom: 224 + 30 * i, height: 24});
  });
  await p.select('A'); p.visible(slots); p.visible(slots);
  assert.equal(Boolean(slots[0].querySelector('iframe')), false);
  assert.ok(p.parsed.filter(text => text === staticText).length <= 1, 'unchanged inert content is not parsed repeatedly');
  // A card can revise a registered template before the factory reads it.
  source.content.textContent = dynamicText;
  slots[0].getBoundingClientRect = () => ({top: 330, bottom: 354, height: 24});
  p.visible(slots);
  assert.equal(Boolean(slots[0].querySelector('iframe')), false);
  assert.equal(p.created.length, 8);
  for (const slot of slots.slice(1)) assert.ok(slot.querySelector('iframe')?.isConnected);
  assert.equal(p.parsed.filter(text => text === dynamicText).length, 1);
  p.visible(slots);
  assert.equal(p.parsed.filter(text => text === dynamicText).length, 1, 'unchanged active content reuses its current classification');
});

test('retirement clears a blocked slot and a late visibility record cannot revive it', async () => {
  for (const mode of ['row', 'source']) {
    const p = page(); await p.start(); await p.select('A');
    const row = p.row(), source = row.querySelector('template[data-dsh-front]'), slot = p.slots()[0];
    const observer = p.frontObserver(); p.visible([slot]);
    assert.equal(p.created.length, 0);
    if (mode === 'row') p.w.dsh.render([]);
    else {
      source.remove();
      assert.ok(slot.isConnected, 'direct removal is pruned on the next installation, not synchronously');
      await p.select('B');
    }
    assert.equal(slot._dshCreate, null); assert.equal(observer.targets.has(slot), false);
    assert.equal(row._dshSlots?.length || 0, 0);
    p.visible([slot]);
    assert.equal(p.created.length, 0); assert.equal(p.pending.length, 0);
  }
});
