import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const start = '<script nonce="n0nce">';
const program = html.slice(html.lastIndexOf(start) + start.length, html.lastIndexOf('</script></body>'));

function menu() {
  const listeners = new Map(), timers = new Map(), menus = [];
  let timerId = 0;
  const chat = {
    addEventListener(name, callback) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(callback);
    },
  };
  const page = {
    document: { getElementById: id => id === 'chat' ? chat : null },
    IntersectionObserver: class {},
    customElements: { get: () => true },
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    DshTavern: { postMessage(raw) {
      const msg = JSON.parse(raw);
      if (msg.type === 'menu') menus.push(msg.node);
    } },
  };
  page.window = page;
  vm.runInNewContext(program, page);
  const row = id => ({ dataset: { node: id }, classList: { contains: c => c === 'mes' }, isConnected: true, parentNode: chat });
  function touch(name, target, ...touches) {
    for (const listener of listeners.get(name)) listener({ target, touches });
  }
  function finishTimers() {
    for (const [id, callback] of [...timers]) {
      if (timers.delete(id)) callback();
    }
  }
  return { chat, a: { parentNode: row('A') }, b: { parentNode: row('B') }, touch, finishTimers, menus };
}

const first = { identifier: 1, clientX: 40, clientY: 40 };
const second = { identifier: 2, clientX: 60, clientY: 40 };

test('a two-finger gesture never opens a message menu, even on different rows', () => {
  for (const end of ['touchend', 'touchcancel']) {
    const { a, b, touch, finishTimers, menus } = menu();
    touch('touchstart', a, first);
    touch('touchstart', b, first, second);
    touch(end, b, first);
    touch(end, a);
    finishTimers();
    assert.deepEqual(menus, []);
    touch('touchstart', b, second);
    finishTimers();
    assert.deepEqual(menus, ['B']);
  }
});

test('two fingers held on one image cannot start either long press', () => {
  const { a, touch, finishTimers, menus } = menu();
  touch('touchstart', a, first);
  touch('touchstart', a, first, second);
  finishTimers();
  assert.deepEqual(menus, []);
});

test('a second touch on the chat background cancels the row press', () => {
  const { chat, a, touch, finishTimers, menus } = menu();
  touch('touchstart', a, first);
  touch('touchstart', chat, first, second);
  finishTimers();
  assert.deepEqual(menus, []);
});

test('a tap or a scrolling finger leaves the menu closed', () => {
  const { a, touch, finishTimers, menus } = menu();
  touch('touchstart', a, first);
  touch('touchend', a);
  touch('touchstart', a, first);
  touch('touchmove', a, { ...first, clientY: 65 });
  finishTimers();
  assert.deepEqual(menus, []);
});

test('a move reporting another contact ends the press inside the row', () => {
  const { a, touch, finishTimers, menus } = menu();
  touch('touchstart', a, first);
  touch('touchmove', a, first, second);
  finishTimers();
  assert.deepEqual(menus, []);
});
