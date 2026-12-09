// Execute the generated page. Only the DOM, hidden-frame script evaluation and
// native reply transport are controlled; button APIs and dispatch are production.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_BUTTON_EVENTS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const turn = () => new Promise(resolve => setImmediate(resolve));
const identity = JSON.parse(process.env.DSH_BUTTON_EVENTS_IDENTITY);
const { owner, key } = identity;

async function canvas(content) {
  const sent = [];
  let document;
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = []; this.dataset = {}; this.attrs = {}; this.className = '';
      this.style = { setProperty() {} };
      this.classList = { contains: () => false, toggle() {} };
    }
    get firstChild() { return this.children[0]; }
    get firstElementChild() { return this.firstChild; }
    get lastElementChild() { return this.children.at(-1); }
    get isConnected() { return this === body || !!this.parentNode?.isConnected; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; }
    addEventListener() {}
    appendChild(e) { e.remove(); this.children.push(e); e.parentNode = this; return e; }
    insertBefore(e) { return this.appendChild(e); }
    remove() { const a = this.parentNode?.children; if (a) a.splice(a.indexOf(this), 1); this.parentNode = null; }
    querySelectorAll() { return []; }
    querySelector() { return null; }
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
    DshTavern: { postMessage(raw) {
      const call = JSON.parse(raw); sent.push(call);
      if (call.type !== 'call') return;
      let result;
      if (call.method === 'snapshot') result = { lastSeq: 0, pathRevision: 'r0', messages: [], variables: [] };
      else if (call.method === 'getVariables') {
        assert.deepEqual(call.params.target, { scope: 'script', scriptOwner: owner });
        result = { target: call.params.target, value: {}, version: '0' };
      } else if (call.method === 'replaceScriptButtons') {
        assert.equal(call.params.asScript, key);
        result = { owner, version: 'buttons-1', buttons: call.params.buttons };
      } else throw new Error('unexpected native call: ' + call.method);
      queueMicrotask(() => host.dsh.answer({ id: call.id, ok: true, result }));
    } },
  };
  host.window = host; vm.runInNewContext(script, host);
  await host.dsh.scripts.ready();
  host.dsh.render([]);
  const child = {}; child.window = child; vm.createContext(child);
  child.document = { createElement: () => ({}), head: {
    appendChild(s) { vm.runInContext(s.textContent, child); },
  } };
  const create = document.createElement, append = body.appendChild.bind(body);
  document.createElement = tag => {
    const el = create(tag); if (tag === 'iframe') el.contentWindow = child; return el;
  };
  body.appendChild = el => { append(el); if (el.onload) queueMicrotask(() => el.onload()); return el; };
  host.dsh.setScripts([{ ...identity, name: 'Card',
    buttonList: [{ name: 'Plan', visible: true }, { name: 'plan', visible: true }], content: `
    window.trace = [];
    window.names = [getButtonEvent('Plan'), getButtonEvent('plan')];
    window.buttonNames = getScriptButtons().map(button => button.name);
    ${content}
  ` }]);
  await turn(); await turn();
  assert.deepEqual([...child.names], ['dsh_button__0__Plan', 'dsh_button__0__plan']);
  assert.deepEqual([...child.buttonNames], ['Plan', 'plan']);
  assert.equal(sent.filter(x => x.method === 'getVariables').length, 1);
  return { child, sent, async press(name) {
    host.dsh.scripts.deliver({ kind: 'button', key, name }); await turn();
    assert.equal(sent.filter(x => x.type === 'issues').length, 0);
    return [...child.trace];
  } };
}

test('button delivery and public emit keep differently cased names separate', async () => {
  const p = await canvas(`
    eventOn(names[0], () => trace.push('Plan'));
    eventOn(names[1], () => trace.push('plan'));
    window.set = () => replaceScriptButtons([{name:'Plan',visible:true},{name:'plan',visible:true}]);
    window.emitLower = () => eventEmit(names[1]);
  `);
  await p.child.set();
  assert.deepEqual(p.sent.filter(x => x.type === 'buttons').at(-1).names, ['Plan', 'plan']);
  assert.deepEqual(await p.press('Plan'), ['Plan']);
  assert.deepEqual(await p.press('plan'), ['Plan', 'plan']);
  await p.child.emitLower();
  assert.deepEqual([...p.child.trace], ['Plan', 'plan', 'plan']);
});

test('once listeners are consumed only by their own button', async () => {
  const p = await canvas(`
    eventOnce(names[0], () => trace.push('Plan'));
    eventOnce(names[1], () => trace.push('plan'));
  `);
  assert.deepEqual(await p.press('Plan'), ['Plan']);
  assert.deepEqual(await p.press('Plan'), ['Plan']);
  assert.deepEqual(await p.press('plan'), ['Plan', 'plan']);
  assert.deepEqual(await p.press('plan'), ['Plan', 'plan']);
});

test('removing and clearing one button preserve the other registration', async () => {
  const p = await canvas(`
    const same = () => trace.push('shared');
    eventOn(names[0], same); eventOn(names[1], same);
    window.removeUpper = () => eventRemoveListener(names[0], same);
    window.clearUpper = () => {
      eventOn(names[0], () => trace.push('upper'));
      eventClearEvent(names[0]);
    };
  `);
  p.child.removeUpper();
  assert.deepEqual(await p.press('Plan'), []);
  assert.deepEqual(await p.press('plan'), ['shared']);
  p.child.clearUpper();
  assert.deepEqual(await p.press('Plan'), ['shared']);
  assert.deepEqual(await p.press('plan'), ['shared', 'shared']);
});

test('ordinary event case aliases and chat change aliases are unchanged', async () => {
  const p = await canvas(`
    eventOn('paint', () => trace.push('lower'));
    eventOn('PAINT', () => trace.push('upper'));
    eventOn('CHAT_CHANGED', () => trace.push('chat'));
    window.emit = name => eventEmit(name);
  `);
  await p.child.emit('paint'); await p.child.emit('PAINT');
  await p.child.emit('CHAT_ID_CHANGED'); await p.child.emit('chat_id_changed');
  assert.deepEqual([...p.child.trace], ['lower', 'upper', 'lower', 'upper', 'chat', 'chat']);
});

test('an appended prototype name and differently cased buttons retain three identities', async () => {
  const p = await canvas(`
    window.append = () => appendInexistentScriptButtons([
      { name: 'constructor', visible: true }, { name: 'Plan', visible: false },
    ]);
    window.read = () => getScriptButtons();
    eventOn(getButtonEvent('constructor'), () => trace.push('constructor'));
    eventOn(names[0], () => trace.push('Plan'));
    eventOn(names[1], () => trace.push('plan'));
  `);
  await p.child.append();
  const expected = [
    { name: 'Plan', visible: true }, { name: 'plan', visible: true },
    { name: 'constructor', visible: true },
  ];
  assert.deepEqual(JSON.parse(JSON.stringify(p.child.read())), expected);
  const writes = p.sent.filter(x => x.method === 'replaceScriptButtons');
  assert.equal(writes.length, 1); assert.deepEqual(writes[0].params.buttons, expected);
  assert.deepEqual(p.sent.filter(x => x.type === 'buttons').at(-1).names, ['Plan', 'plan', 'constructor']);
  assert.deepEqual(await p.press('constructor'), ['constructor']);
  assert.deepEqual(await p.press('Plan'), ['constructor', 'Plan']);
  assert.deepEqual(await p.press('plan'), ['constructor', 'Plan', 'plan']);
});
