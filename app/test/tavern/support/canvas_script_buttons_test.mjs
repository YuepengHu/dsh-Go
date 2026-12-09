import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_SCRIPT_BUTTON_PAGE, 'utf8');
const identity = JSON.parse(process.env.DSH_SCRIPT_BUTTON_IDENTITY);
const tag = '<script nonce="n0nce">';
const code = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));
const turn = () => new Promise(resolve => setImmediate(resolve));
const copy = value => JSON.parse(JSON.stringify(value));

// Run the generated parent page and its actual hidden-script setup. Only the
// DOM load notification and native replies are controlled by this fixture.
async function canvas(initial = []) {
  const sent = [], child = {};
  child.window = child; vm.createContext(child);
  child.document = { createElement: () => ({}), head: {
    appendChild(script) { vm.runInContext(script.textContent, child); },
  } };
  class Element {
    constructor(tag) { this.tag = tag; }
    children = []; dataset = {}; attrs = {}; style = { setProperty() {} }; className = '';
    classList = { contains: () => false, toggle() {} };
    get firstChild() { return this.children[0]; }
    get firstElementChild() { return this.firstChild; }
    get lastElementChild() { return this.children.at(-1); }
    get isConnected() { return this === body || !!this.parentNode?.isConnected; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; }
    addEventListener() {}
    appendChild(e) {
      e.remove(); this.children.push(e); e.parentNode = this;
      if (e.onload) queueMicrotask(() => e.onload());
      return e;
    }
    insertBefore(e) { return this.appendChild(e); }
    remove() {
      const a = this.parentNode?.children;
      if (a) a.splice(a.indexOf(this), 1);
      this.parentNode = null;
    }
    querySelectorAll() { return []; }
    querySelector() { return null; }
  }
  const body = new Element('body'), chat = new Element('div'); body.appendChild(chat);
  const document = { body, documentElement: new Element('html'),
    getElementById: id => id === 'chat' ? chat : null, querySelectorAll: () => [],
    createElement(tag) {
      const e = new Element(tag);
      if (tag === 'iframe') e.contentWindow = child;
      return e;
    } };
  const w = { document, setTimeout, clearTimeout, scrollY: 0, innerHeight: 640,
    addEventListener() {}, removeEventListener() {}, scrollTo() {}, requestAnimationFrame() {},
    customElements: { get: () => true },
    IntersectionObserver: class { observe() {} unobserve() {} takeRecords() { return []; } },
    MutationObserver: class { observe() {} disconnect() {} },
    DshTavern: { postMessage(raw) {
      const call = JSON.parse(raw); sent.push(call);
      if (call.type !== 'call') return;
      let result;
      if (call.method === 'snapshot') result = { messages: [], variables: [], lastSeq: 0 };
      else if (call.method === 'getVariables') {
        assert.deepEqual(call.params.target, { scope: 'script', scriptOwner: identity.owner });
        result = { target: call.params.target, value: {}, version: '0' };
      } else if (call.method === 'replaceScriptButtons') {
        assert.equal(call.params.asScript, identity.key);
        result = { owner: identity.owner, version: '1', buttons: call.params.buttons };
      } else assert.fail('Unexpected bridge call: ' + call.method);
      queueMicrotask(() => w.dsh.answer({ id: call.id, ok: true, result }));
    } },
  };
  w.window = w; vm.runInNewContext(code, w);
  await w.dsh.scripts.ready(); w.dsh.render([]);
  w.dsh.setScripts([{ ...identity, name: 'Buttons', buttonList: copy(initial), content: `
    window.append = buttons => appendInexistentScriptButtons(buttons);
    window.read = () => getScriptButtons();
  ` }]);
  await turn(); await turn();
  assert.equal(typeof child.append, 'function');
  assert.equal(sent.filter(x => x.method === 'getVariables').length, 1);
  return { child, sent };
}

function check(p, expected) {
  assert.deepEqual(copy(p.child.read()), expected);
  const writes = p.sent.filter(x => x.method === 'replaceScriptButtons');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].params.buttons, expected);
  const shown = p.sent.filter(x => x.type === 'buttons').at(-1);
  assert.equal(shown.key, identity.key);
  assert.deepEqual(shown.names, expected.filter(b => b.visible).map(b => b.name));
}

test('absent prototype member names are appended as ordinary script buttons', async () => {
  const p = await canvas();
  const buttons = [
    { name: 'constructor', visible: true },
    { name: 'toString', visible: false },
    { name: 'hasOwnProperty', visible: true },
  ];
  await p.child.append(buttons);
  check(p, buttons);
});

test('existing names retain their order and visibility while new names append once', async () => {
  const initial = [{ name: 'toString', visible: false }, { name: '已有', visible: true }];
  const p = await canvas(initial);
  await p.child.append([
    { name: 'toString', visible: true }, { name: '已有', visible: false },
    { name: 'constructor', visible: true }, { name: 'constructor', visible: false },
    { name: '普通', visible: false }, { name: '普通', visible: true },
  ]);
  check(p, [...initial, { name: 'constructor', visible: true }, { name: '普通', visible: false }]);
});

test('ordinary append keeps the first batch entry and leaves caller values detached', async () => {
  const initial = [{ name: 'Keep', visible: false }], p = await canvas(initial);
  const input = [
    { name: 'Keep', visible: true }, { name: 'Add', visible: true },
    { name: 'Add', visible: false }, { name: 'Other', visible: false },
  ];
  const before = copy(input);
  await p.child.append(input);
  const expected = [...initial, { name: 'Add', visible: true }, { name: 'Other', visible: false }];
  check(p, expected); assert.deepEqual(input, before);
  input[1].name = 'caller change';
  const returned = p.child.read(); returned[0].visible = true;
  assert.deepEqual(copy(p.child.read()), expected);
});
