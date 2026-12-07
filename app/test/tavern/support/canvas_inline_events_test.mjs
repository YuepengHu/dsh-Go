import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_INLINE_EVENTS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const code = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const turn = () => new Promise(resolve => setImmediate(resolve));

function page(weak) {
  const effects = [], calls = [];
  const w = { effects, setTimeout, clearTimeout, scrollTo() {}, customElements: { get: () => true },
    IntersectionObserver: class { observe() {} unobserve() {} takeRecords() { return []; } },
    DshTavern: { postMessage(s) { calls.push(JSON.parse(s)); } } };
  w.WeakRef = weak ? WeakRef : undefined;
  w.window = w;
  const context = vm.createContext(w);

  class Element {
    constructor(tag) { this.tag = tag; }
    attrs = {}; dataset = {}; children = [];
    classList = { contains: s => s === this.className, toggle() {} };
    get firstChild() { return this.children[0]; }
    get firstElementChild() { return this.firstChild; }
    get lastElementChild() { return this.children.at(-1); }
    get nextElementSibling() { const c = this.parentNode?.children ?? []; return c[c.indexOf(this) + 1]; }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    get isConnected() { return this === chat || !!this.parentNode?.isConnected; }
    get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
    setAttribute(k, v) { this.attrs[k] = v; }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; }
    capture = {};
    addEventListener(type, fn, capture) {
      if (capture === true) (this.capture[type] ??= []).push(fn);
    }
    insertBefore(e, at) {
      e.remove();
      this.children.splice(at ? this.children.indexOf(at) : this.children.length, 0, e);
      e.parentNode = this;
    }
    appendChild(e) { this.insertBefore(e, null); }
    remove() {
      if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
      this.parentNode = null;
    }
    replaceChild(n, old) {
      this.insertBefore(n, old);
      old.remove();
      if (n.tag !== 'script' || !n.isConnected) return;
      vm.runInContext(n.text, context);
    }
    set innerHTML(markup) {
      for (const child of [...this.children]) child.remove();
      this.markup = markup;
      if (!markup.includes('<script')) return;
      for (const match of markup.matchAll(/<script>(.*?)<\/script>/g)) {
        const script = new Element('script');
        script.text = match[1];
        this.appendChild(script);
      }
    }
    get innerHTML() { return this.markup; }
    querySelectorAll(s) {
      return this.children.flatMap(c => [...(s === c.tag || s === '.' + c.className ? [c] : []), ...c.querySelectorAll(s)]);
    }
    querySelector(s) { return this.querySelectorAll(s)[0]; }
  }
  const chat = new Element('div');
  w.document = { body: { scrollHeight: 0 }, getElementById: id => id === 'chat' ? chat : null,
    querySelectorAll: () => [], createElement: tag => new Element(tag) };
  vm.runInContext(code, context);
  function click(target, currentTarget, body) {
    const previous = w.event;
    const event = { type: 'click', target, currentTarget };
    w.event = event;
    try {
      const path = [];
      for (let parent = target; parent; parent = parent.parentNode) path.unshift(parent);
      for (const parent of path) {
        event.currentTarget = parent;
        for (const fn of parent.capture.click ?? []) fn.call(parent, event);
      }
      event.currentTarget = currentTarget;
      const handler = vm.runInContext('(function onclick(event) {' + body + '\n})', context);
      return handler.call(currentTarget, event);
    } finally {
      w.event = previous;
    }
  }
  return { w, effects, calls, chat, click };
}


const message = (id, node, body) => ({ node, mesid: id, name: 'C', html: '<script>' + body + '</script>' });

async function start(weak, bodies) {
  const host = page(weak), { w, effects, calls } = host;
  let serial = 0;
  w.next = () => ++serial;
  w.shared = () => effects.push('shared');
  w.subscribeNested = () => w.eventOn('nested', w.shared);
  w.saved = [];
  const entries = bodies.map((body, id) => message(id, 'n' + id, body));
  w.dsh.render(entries);
  w.dsh.answer({ id: calls.find(c => c.method === 'snapshot').id, ok: true, result: {
    messages: entries.map(e => ({ ref: { chatId: 'chat', nodeId: e.node }, messageId: e.mesid })),
    variables: [],
  } });
  await turn();
  async function emit(name) {
    effects.length = 0;
    await w.eventEmit(name);
    return effects.slice().sort();
  }
  return { ...host, entries, emit };
}

const content = `(() => { const id = next();
  eventOn(tavern_events.MESSAGE_RECEIVED, () => effects.push(id));
  eventOnce('once', () => effects.push(id));
  eventOn('shared', shared);
  saved.push(() => eventOn('late', () => effects.push(id)));
})()`.replaceAll('\n', ' ');

for (const weak of [true, false]) {
  test('redrawing or removing a row releases just its ordinary and one-shot callbacks, WeakRef ' + weak, async () => {
    const { w, effects, entries, emit } = await start(weak, [content, content]);
    w.eventOn('MESSAGE_RECEIVED', () => effects.push('page'));
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [1, 2, 'page']);
    await w.renderOneMessage(0);
    await turn();
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [2, 3, 'page']);
    assert.deepEqual(await emit('shared'), ['shared', 'shared']);
    assert.deepEqual(await emit('once'), [2, 3]);
    assert.deepEqual(await emit('once'), []);
    w.dsh.render([entries[1], entries[0]].map((e, i) => ({ ...e, mesid: i })));
    await turn();
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [2, 3, 'page']);
    w.dsh.render([{ ...entries[1], mesid: 0 }]);
    await turn();
    assert.deepEqual(await emit('shared'), ['shared']);
    w.dsh.render([]);
    await turn();
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), ['page']);
    assert.deepEqual(await emit('shared'), []);
  });

  test('replacing another live message body retires its old callbacks and delayed registrations, WeakRef ' + weak, async () => {
    const { w, entries, chat, emit } = await start(weak, [content, content]);
    const oldFirst = w.saved[0], oldSecond = w.saved[1];
    const detached = w.document.createElement('div');
    detached.className = 'mes_text';
    await w.renderOneMessage(0, detached);
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [1, 2]);
    const secondRow = chat.children[1];
    await w.renderOneMessage(0, secondRow);
    assert.equal(chat.children[1], secondRow);
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [1]);
    await w.renderOneMessage(0);
    await turn();
    w.eventOn('ask', () => { oldFirst(); oldSecond(); w.saved[2](); });
    await w.eventEmit('ask');
    assert.deepEqual(await emit('late'), [3]);
    w.dsh.render([entries[0], { ...entries[1], html: entries[1].html + ' changed' }]);
    await turn();
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [3, 4]);
  });

  test('shared functions and their nested registrations keep the subscribing row, WeakRef ' + weak, async () => {
    const body = `saved.push({ handle: eventOn('shared', shared), clear: () => eventClearEvent('shared') });
      eventOn('start', subscribeNested)`.replaceAll('\n', ' ');
    const { w, emit } = await start(weak, [body, body]);
    const old = w.saved[0];
    const pageHandle = w.eventOn('shared', w.shared);
    assert.deepEqual(await emit('shared'), ['shared', 'shared', 'shared']);
    await w.eventEmit('start');
    assert.deepEqual(await emit('nested'), ['shared', 'shared']);
    await w.renderOneMessage(0);
    await turn();
    old.handle.stop();
    assert.deepEqual(await emit('nested'), ['shared']);
    w.saved[1].clear();
    assert.deepEqual(await emit('shared'), ['shared', 'shared']);
    pageHandle.stop();
    assert.deepEqual(await emit('shared'), ['shared']);
  });
}

test('an inline button can remove and clear its own row subscriptions', async () => {
  const body = `(() => { const id = next(); eventOn('tick', shared);
    eventOn('clear', () => effects.push(id)); saved.push(() => eventClearEvent('clear')); })()`.replaceAll('\n', ' ');
  const { w, chat, effects, emit, click } = await start(true, [body, body]);
  const pageHandle = w.eventOn('tick', w.shared);
  w.eventOn('clear', () => effects.push('page'));
  const button = w.document.createElement('button'), span = w.document.createElement('span');
  chat.children[0].querySelector('.mes_text').appendChild(button);
  button.appendChild(span);
  click(span, button, "eventRemoveListener('tick', shared); eventClearEvent('clear')");
  assert.deepEqual(await emit('clear'), [2, 'page']);
  pageHandle.stop();
  assert.deepEqual(await emit('tick'), ['shared']);
  // A named callback from the other row still clears that row during this click.
  click(span, button, 'saved[1]()');
  assert.deepEqual(await emit('clear'), ['page']);
});

test('a delegated click and a nested tavern event retain the receiving scope', async () => {
  const body = `(() => { const id=next(); eventOn('clear', () => effects.push(id)); })()`;
  const { w, chat, effects, emit, click } = await start(true, [body, body]);
  const button = w.document.createElement('button');
  chat.children[0].querySelector('.mes_text').appendChild(button);
  w.eventOn('clear', () => effects.push('page'));
  click(button, chat, "eventClearEvent('clear')");
  assert.deepEqual(await emit('clear'), [1, 2]);
  w.eventOn('clear', () => effects.push('page'));
  w.eventOn('drive', () => w.eventClearEvent('clear'));
  await click(button, button, "return eventEmit('drive')");
  assert.deepEqual(await emit('clear'), [1, 2]);
});

test('a new inline click dispatched by a page listener belongs to the clicked row', async () => {
  const body = `(() => { const id=next(); eventOn('clear', () => effects.push(id)); })()`;
  const { w, chat, effects, emit, click } = await start(true, [body, body]);
  const button = w.document.createElement('button');
  chat.children[0].querySelector('.mes_text').appendChild(button);
  w.eventOn('clear', () => effects.push('page'));
  w.eventOn('drive', () => click(button, button, "eventClearEvent('clear')"));
  await w.eventEmit('drive');
  assert.deepEqual(await emit('clear'), [2, 'page']);
});

test('a named row listener can click another row and receive a Tavern event back', async () => {
  const body = `(() => { const id = next();
    for (const key of ['clear', 'delegate', 'inner']) eventOn(key, () => effects.push(id));
    if (id === 2) {
      eventOn('click first', () => clickFirst());
      eventOn('clear second', () => eventClearEvent('inner'));
    }
  })()`.replaceAll('\n', ' ');
  const { w, chat, effects, emit, click } = await start(true, [body, body]);
  const button = w.document.createElement('button'), span = w.document.createElement('span');
  chat.children[0].querySelector('.mes_text').appendChild(button);
  button.appendChild(span);
  for (const key of ['clear', 'delegate', 'inner']) w.eventOn(key, () => effects.push('page'));
  w.clickFirst = () => {
    click(span, chat, "eventClearEvent('delegate')");
    return click(span, button, "eventClearEvent('clear'); return eventEmit('clear second')");
  };
  await w.eventEmit('click first');
  assert.deepEqual(await emit('clear'), [2, 'page']);
  assert.deepEqual(await emit('inner'), [1, 'page']);
  assert.deepEqual(await emit('delegate'), [1, 2]);
});

test('a click sent by the page cannot lend its row to a named helper', async () => {
  const body = `(() => { const id = next();
    eventOn('clear', () => effects.push(id)); saved.push(() => eventClearEvent('clear'));
  })()`.replaceAll('\n', ' ');
  const { w, chat, entries, effects, emit, click } = await start(true, [body, body]);
  const button = w.document.createElement('button');
  chat.children[0].querySelector('.mes_text').appendChild(button);
  w.eventOn('clear', () => effects.push('page'));
  w.eventOn('drive', () => click(button, button, 'saved[1]()'));
  await w.eventEmit('drive');
  assert.deepEqual(await emit('clear'), [1, 'page']);
  w.dsh.render([entries[0]]);
  await turn();
  await w.eventEmit('drive');
  assert.deepEqual(await emit('clear'), [1, 'page']);
});

test('a named helper called by a new click keeps its own source even when that row initiated the click', async () => {
  const body = `(() => { const id = next();
    saved.push(() => eventOn('helper', () => effects.push(id)));
    if (id === 2) {
      function clickThroughTwoHelpers() { return clickFirst(); }
      function sendClick() { return clickThroughTwoHelpers(); }
      eventOn('drive', sendClick);
    }
  })()`.replaceAll('\n', ' ');
  const { w, chat, entries, click, emit } = await start(true, [body, body]);
  const first = w.document.createElement('button'), second = w.document.createElement('button');
  chat.children[0].querySelector('.mes_text').appendChild(first);
  first.appendChild(second);
  w.clickAgain = () => click(second, second, 'saved[1]()');
  w.clickFirst = () => click(first, first, "eventOn('bare', () => effects.push('first')); clickAgain(); saved[1]()");
  await w.eventEmit('drive');
  assert.deepEqual(await emit('helper'), [2, 2]);
  assert.deepEqual(await emit('bare'), ['first']);
  w.dsh.render([{ ...entries[1], mesid: 0 }]);
  await turn();
  assert.deepEqual(await emit('helper'), [2, 2]);
  assert.deepEqual(await emit('bare'), []);
});

for (const weak of [true, false]) {
  test('buttons in a replacement body can subscribe until that body is replaced again, WeakRef ' + weak, async () => {
    const { w, chat, effects, click, emit } = await start(weak, [content, content]);
    const body = chat.children[1].querySelector('.mes_text');
    const subscribe = () => {
      const button = w.document.createElement('button');
      body.appendChild(button);
      click(button, button, "eventOn('fresh', () => effects.push('replacement'))");
    };
    await w.renderOneMessage(0, body);
    w.saved[1]();
    subscribe();
    assert.deepEqual(await emit('fresh'), ['replacement']);
    assert.deepEqual(await emit('late'), []);
    await w.renderOneMessage(0, body);
    assert.deepEqual(await emit('fresh'), []);
    subscribe();
    assert.deepEqual(await emit('fresh'), ['replacement']);
  });
}
