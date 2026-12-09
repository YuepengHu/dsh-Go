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
    // HTML attribute handlers use their element as a lexical environment.
    currentTarget.setAttribute('onclick', body);
    const handler = vm.compileFunction(currentTarget.getAttribute('onclick'), ['event'], {
      parsingContext: context, contextExtensions: [currentTarget],
    });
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

for (const weak of [true, false]) {
  test('a card removes its row before the next event without a canvas redraw, WeakRef ' + weak, async () => {
    const { w, chat, emit, effects } = await start(weak, [content, content]);
    const first = chat.children[0];
    w.eventOn('MESSAGE_RECEIVED', () => effects.push('page'));
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [1, 2, 'page']);
    first.remove();
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [2, 'page']);
    chat.appendChild(first);
    assert.deepEqual(await emit('once'), [2]);
  });

  test('a handler detached earlier in the same dispatch is skipped, WeakRef ' + weak, async () => {
    const { w, chat, emit, effects } = await start(weak, [content, content]);
    w.eventMakeFirst('MESSAGE_RECEIVED', () => { chat.children[0].remove(); effects.push('page'); });
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [2, 'page']);
  });

  test('a streaming button owns its subscriptions until its body changes or the preview closes, WeakRef ' + weak, async () => {
    const { w, chat, click, emit, effects } = await start(weak, [content]);
    w.addEventListener = w.removeEventListener = () => {};
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.eventOn('stream button', () => effects.push('page'));
    function listen(label) {
      const row = chat.lastElementChild;
      assert.equal(row.dataset.node, '');
      const button = w.document.createElement('button');
      row.querySelector('.mes_text').appendChild(button);
      click(button, button, "eventOn('stream button', () => effects.push('" + label + "'))");
    }
    w.dsh.stream('C', '<p>first</p>');
    listen('first');
    assert.deepEqual(await emit('stream button'), ['first', 'page']);
    w.dsh.stream('C', '<p>second</p>');
    assert.deepEqual(await emit('stream button'), ['page']);
    listen('second');
    assert.deepEqual(await emit('stream button'), ['page', 'second']);
    w.dsh.stream('', null);
    assert.deepEqual(await emit('stream button'), ['page']);
    assert.deepEqual(await emit('MESSAGE_RECEIVED'), [1]);
  });
}

test('only a subscribed chat row starts direct-child observation, and a row moved back before delivery survives', async () => {
  const deferred = "saved.push(() => eventOn('tracked', shared));";
  const { w, chat, emit } = await start(true, [deferred, deferred]);
  let callback, starts = 0, stops = 0;
  w.MutationObserver = class {
    constructor(fn) { callback = fn; }
    observe(target, options) {
      assert.equal(target, chat);
      assert.deepEqual({ ...options }, { childList: true });
      starts++;
    }
    disconnect() { stops++; }
  };
  w.eventOn('page only', w.shared);
  assert.equal(starts, 0);
  w.saved[0]();
  w.saved[1]();
  assert.equal(starts, 1);
  const [first, second] = chat.children;
  first.remove();
  chat.appendChild(first);
  second.remove();
  callback([{ removedNodes: [first] }, { removedNodes: [second] }]);
  chat.appendChild(second);
  assert.deepEqual(await emit('tracked'), ['shared']);
  assert.equal(stops, 0);
  first.remove();
  callback([{ removedNodes: [first] }]);
  assert.equal(stops, 1);
  chat.appendChild(first);
  assert.deepEqual(await emit('tracked'), []);
});

for (const weak of [true, false]) {
  test('overlapping async button subscriptions retain their own body generation, WeakRef ' + weak, async () => {
    const { w, chat, entries, click, emit } = await start(weak, [content, content]);
    const bodies = chat.children.map(row => row.querySelector('.mes_text'));
    const release = {};
    async function subscribe(id, name) {
      await w.renderOneMessage(id, bodies[id]);
      w[name] = new Promise(resolve => { release[name] = resolve; });
      const button = w.document.createElement('button');
      bodies[id].appendChild(button);
      click(button, button, "eventOnce('start', async () => { await " + name +
        "; eventOn('tick', shared); eventOnce('once', shared); })");
    }
    await subscribe(0, 'oldA');
    await subscribe(1, 'liveB');
    const first = w.eventEmit('start');
    await subscribe(0, 'newA');
    const second = w.eventEmit('start');
    w.eventOn('tick', w.shared);
    w.eventOnce('once', w.shared);
    release.liveB();
    release.oldA();
    await first;
    release.newA();
    await second;
    assert.deepEqual(await emit('tick'), ['shared', 'shared', 'shared']);
    assert.deepEqual(await emit('once'), ['shared', 'shared', 'shared']);
    assert.deepEqual(await emit('once'), []);
    w.eventClearEvent('tick');
    assert.deepEqual(await emit('tick'), ['shared', 'shared']);
    w.dsh.render([entries[1]]);
    assert.deepEqual(await emit('tick'), ['shared']);
    w.dsh.render([]);
    assert.deepEqual(await emit('tick'), []);
  });
}

test('an inline click can defer its first subscription until after the body was replaced', async () => {
  const { w, chat, emit, click } = await start(true, [content, content]);
  let release;
  w.gate = new Promise(resolve => { release = resolve; });
  for (const row of chat.children) {
    const button = w.document.createElement('button');
    row.querySelector('.mes_text').appendChild(button);
    click(button, button, "gate.then(() => eventOn('deferred', shared))");
  }
  await w.renderOneMessage(0, chat.children[0].querySelector('.mes_text'));
  release();
  await turn();
  w.eventClearEvent('deferred');
  assert.deepEqual(await emit('deferred'), ['shared']);
  w.dsh.render([]);
  assert.deepEqual(await emit('deferred'), []);
});

test('a button moving between rows keeps methods captured by each click and discards ambiguous late registrations', async () => {
  const { w, chat, emit, click } = await start(true, [content, content]);
  const [first, second] = chat.children.map(row => row.querySelector('.mes_text'));
  const button = w.document.createElement('button');
  const release = {};
  w.gates = {};
  for (const id of ['A', 'B']) w.gates[id] = new Promise(resolve => { release[id] = resolve; });
  const handler = "const id = locationId, subscribe = eventOn; eventOn('live-' + id, shared); " +
    "eventOnce('start-' + id, async () => { await gates[id]; subscribe('tick', () => effects.push(id)); eventOn('unknown', shared); })";
  first.appendChild(button);
  w.locationId = 'A';
  click(button, button, handler);
  const a = w.eventEmit('start-A');
  second.appendChild(button);
  w.locationId = 'B';
  click(button, button, handler);
  const b = w.eventEmit('start-B');
  await w.renderOneMessage(0, first);
  assert.deepEqual(await emit('live-A'), []);
  assert.deepEqual(await emit('live-B'), ['shared']);
  release.B();
  release.A();
  await Promise.all([a,b]);
  assert.deepEqual(await emit('tick'), ['B']);
  assert.deepEqual(await emit('unknown'), []);
  await w.renderOneMessage(1, second);
  assert.deepEqual(await emit('live-B'), []);
  assert.deepEqual(await emit('tick'), []);
});

test('a live button helper called by another listener uses the receiving listener, while a retired helper cannot subscribe', async () => {
  const { w, chat, emit, click } = await start(true, [content, content]);
  const [a, b] = chat.children.map(row => row.querySelector('.mes_text'));
  const left = w.document.createElement('button'), right = w.document.createElement('button');
  a.appendChild(left);
  b.appendChild(right);
  click(left, left, "eventOn('anchor', shared); window.fromLeft = key => eventOn(key,shared)");
  click(right, right, "eventOn('start', () => fromLeft('received'))");
  await w.eventEmit('start');
  await w.renderOneMessage(0,a);
  assert.deepEqual(await emit('received'), ['shared']);
  click(right, right, "fromLeft('retired')");
  assert.deepEqual(await emit('retired'), []);
  await w.renderOneMessage(1,b);
  assert.deepEqual(await emit('received'), []);
});

test('an inline scope honors card overrides on the element and on the page', async () => {
  for (const mode of ['element', 'page', 'attribute']) {
    const { w, chat, click } = await start(true, [content]);
    const button = w.document.createElement('button');
    chat.children[0].querySelector('.mes_text').appendChild(button);
    let calls = 0;
    w.custom = () => { calls++; };
    const original = w.eventOn;
    if (mode === 'attribute') {
      click(button, button, "{ eventOn = custom; eventOn('seed', shared); }");
      assert.equal(w.eventOn, w.custom);
    } else {
      click(button, button, "eventOn('seed', shared)");
      if (mode === 'element') button.eventOn = w.custom;
      else w.eventOn = w.custom;
      click(button, button, "eventOn('next', shared)");
      if (mode === 'element') {
        assert.equal(w.eventOn, original);
        assert.ok(Object.keys(button).includes('eventOn'));
      }
    }
    assert.equal(calls, 1);
  }
});

test('a message waiting for an existing page operation does not take ownership of it', async () => {
  const { w, chat, emit, click } = await start(true, [content]);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  w.alreadyRunning = (async () => { await gate; w.eventOn('page tick', w.shared); })();
  const body = chat.children[0].querySelector('.mes_text'), button = w.document.createElement('button');
  body.appendChild(button);
  click(button, button, "eventOn('start', () => alreadyRunning)");
  const done = w.eventEmit('start');
  await w.renderOneMessage(0, body);
  release();
  await done;
  assert.deepEqual(await emit('page tick'), ['shared']);
  w.eventClearEvent('page tick');
  assert.deepEqual(await emit('page tick'), []);
});

for (const receiver of ['row', 'page']) {
  test('a ' + receiver + ' listener keeps subscriptions read during its sender’s click', async () => {
    const { w, chat, click, emit } = await start(true, [content, content]);
    const [a, b] = chat.children.map(row => row.querySelector('.mes_text'));
    const left = w.document.createElement('button'), right = w.document.createElement('button');
    a.appendChild(left);
    b.appendChild(right);
    const send = "window.fromLeft = () => { eventOn('direct', shared); window.subscribe = eventOn; }; " +
      "if (window.launch) window.done = eventEmit('start')";
    click(left, left, send);
    if (receiver === 'row') click(right, right, "eventOn('start', () => fromLeft())");
    else w.eventOn('start', () => w.fromLeft());
    w.launch = true;
    click(left, left, send);
    await w.done;
    w.subscribe('later', w.shared);
    await w.renderOneMessage(0, a);
    for (const name of ['direct', 'later']) assert.deepEqual(await emit(name), ['shared'], name);
    await w.renderOneMessage(1, b);
    const after = receiver === 'row' ? [] : ['shared'];
    for (const name of ['direct', 'later']) {
      assert.deepEqual(await emit(name), after, name);
      w.eventClearEvent(name);
      assert.deepEqual(await emit(name), []);
    }
  });
}

for (const retired of [0, 1]) {
  test('a synchronous receiver cannot subscribe through a retired ' + (retired ? 'receiver' : 'sender'), async () => {
    const { w, chat, click, emit } = await start(true, [content, content]);
    const bodies = chat.children.map(row => row.querySelector('.mes_text'));
    const [left, right] = bodies.map(body => {
      const button = w.document.createElement('button');
      body.appendChild(button);
      return button;
    });
    w.retire = () => w.renderOneMessage(retired, bodies[retired]);
    const send = "window.fromLeft = () => eventOn('stale', shared); if(window.launch) window.done = eventEmit('start')";
    click(left, left, send);
    click(right, right, "eventOn('start', () => { retire(); fromLeft(); })");
    w.launch = true;
    click(left, left, send);
    await w.done;
    assert.deepEqual(await emit('stale'), []);
  });
}

test('an incremental row reorder keeps the existing body registrations and physical nodes', async () => {
  const { w, chat, emit } = await start(true, [content, content]);
  const [first, second] = chat.children;
  w.dsh.render({ length: 2, changes: [[0, 1, 0], [1, 0, 1]] });
  assert.equal(chat.children[0], second);
  assert.equal(chat.children[1], first);
  assert.deepEqual(await emit('MESSAGE_RECEIVED'), [1, 2]);
});

test('an unchanged streaming body keeps its subscriptions until the final render', async () => {
  const { w, chat, entries, click, emit } = await start(true, ['']);
  w.addEventListener = w.removeEventListener = () => {};
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.dsh.stream('C', '<p>one</p>');
  const row = chat.lastElementChild, button = w.document.createElement('button');
  row.querySelector('.mes_text').appendChild(button);
  click(button, button, "eventOn('same-stream', shared)");
  w.dsh.stream('C', '<p>one</p>');
  assert.equal(chat.lastElementChild, row);
  assert.equal(button.isConnected, true);
  assert.deepEqual(await emit('same-stream'), ['shared']);
  w.dsh.render(entries);
  assert.deepEqual(await emit('same-stream'), []);
});

test('a body MVU listener retains cache and candidate reads, then retires with its body', async () => {
  const { w, chat, effects, calls } = await start(true, [
    "eventOn('mag_variable_update_ended', data => effects.push(getCurrentMessageId()+':'+data.count+':'+getVariables({type:'message',message_id:0}).count));",
  ]);
  const message = { ref: { chatId: 'chat', nodeId: 'n0' }, messageId: 0, data: { count: 1 } };
  w.dsh.scripts.deliver({ kind: 'cache', seq: 1, delta: {
    baseRevision: null, newRevision: 'r1', upsertMessages: [message],
  } });
  await turn();
  assert.deepEqual(effects, ['0:1:1']);
  effects.length = 0;
  w.dsh.scripts.deliver({ kind: 'lifecycle', namespace: 'tavern', name: 'mag_variable_update_ended',
    eventId: 'mvu-1', nodeRef: message.ref, args: [{ count: 3 }, { count: 1 }] });
  await turn();
  await turn();
  assert.deepEqual(effects, ['0:3:3']);
  assert.equal(calls.find(call => call.eventId === 'mvu-1').status, 'completed');
  effects.length = 0;
  await w.renderOneMessage(0, chat.children[0].querySelector('.mes_text'));
  message.data = { count: 4 };
  w.dsh.scripts.deliver({ kind: 'cache', seq: 2, delta: {
    baseRevision: 'r1', newRevision: 'r1', upsertMessages: [message],
  } });
  await turn();
  assert.deepEqual(effects, []);
});

test('a live front cannot lend its owner to a retired named body helper', async () => {
  const { w, chat, entries, emit } = await start(true, [
    "window.savedBodySubscribe = name => eventOn(name, () => effects.push('old-body'));", '',
  ]);
  const saved = w.savedBodySubscribe;
  assert.equal(typeof saved, 'function');
  w.dsh.render([entries[1]]);
  await turn();
  saved('ordinary-late');
  assert.deepEqual(await emit('ordinary-late'), []);

  // Install the normal frame API on the remaining row. The fixture controls
  // document/theme plumbing; openFront and the exported event APIs are real.
  w.addEventListener = w.removeEventListener = () => {};
  w.innerHeight = 640;
  w.scrollY = 0;
  w.MutationObserver = class { observe() {} disconnect() {} };
  w.document.documentElement = { style: { getPropertyValue: () => '', getPropertyPriority: () => '' } };
  w.getComputedStyle = () => ({ getPropertyValue: () => '', fontSize: '16px', lineHeight: '24px', fontFamily: 'serif' });
  const frame = w.document.createElement('iframe');
  frame.ownerDocument = w.document;
  frame.setAttribute('data-dsh-message', '0');
  frame.dataset.dshMessage = '0';
  chat.children[0].querySelector('.mes_text').appendChild(frame);
  const doc = Object.assign(new EventTarget(), {
    readyState: 'loading', head: { insertBefore() {} }, documentElement: { style: { setProperty() {} } }, body: {},
    querySelectorAll: () => [], createElement: () => ({}),
  });
  const events = new EventTarget(), child = {
    document: doc, frameElement: frame, parent: w, addEventListener: events.addEventListener.bind(events),
  };
  child.window = child;
  w.dsh.openFront(child);
  assert.equal(typeof child.eventOn, 'function');

  child.eventOn('front-drive', () => {
    saved('via-current-front');
    w.eventOn('ordinary-front', () => w.effects.push('front'));
  });
  await w.eventEmit('front-drive');
  assert.deepEqual(await emit('via-current-front'), []);
  assert.deepEqual(await emit('ordinary-front'), ['front']);
  child.eventClearEvent('ordinary-front');
  assert.deepEqual(await emit('ordinary-front'), []);
});

test('a live body method cannot lend its owner to a retired named body helper', async () => {
  const { w, chat, entries, emit, click } = await start(true, [
    "window.retiredHelper = fn => fn('via-live-body-method', () => effects.push('old-body'));", '',
  ]);
  const saved = w.retiredHelper, button = w.document.createElement('button');
  chat.children[1].querySelector('.mes_text').appendChild(button);
  click(button, button, 'window.liveBodyMethod = eventOn');
  assert.equal(typeof w.liveBodyMethod, 'function');
  w.dsh.render([entries[1]]);
  await turn();
  saved(w.liveBodyMethod);
  assert.deepEqual(await emit('via-live-body-method'), []);
  const handle = w.liveBodyMethod('ordinary-live-body', w.shared);
  assert.deepEqual(await emit('ordinary-live-body'), ['shared']);
  handle.stop();
  assert.deepEqual(await emit('ordinary-live-body'), []);
});
