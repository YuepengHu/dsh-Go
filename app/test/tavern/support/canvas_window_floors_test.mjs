import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));

class Element {
  dataset = {};
  children = [];
  attributes = new Map();
  classList = { contains: () => false, toggle() {} };
  get firstChild() { return this.children[0]; }
  get firstElementChild() { return this.firstChild; }
  get lastElementChild() { return this.children.at(-1); }
  get nextElementSibling() {
    const siblings = this.parentNode.children;
    return siblings[siblings.indexOf(this) + 1];
  }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  addEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  appendChild(node) { this.insertBefore(node, null); }
  insertBefore(node, next) {
    node.remove();
    this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, node);
    node.parentNode = this;
  }
  remove() {
    if (this.parentNode) {
      const siblings = this.parentNode.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parentNode = null;
    }
  }
}

function canvas() {
  const chat = new Element(), calls = [];
  const host = {
    addEventListener() {},
    document: {
      body: { scrollHeight: 0 }, getElementById: id => id === 'chat' ? chat : null,
      createElement: () => new Element(), querySelectorAll: () => [],
    },
    innerHeight: 600, scrollY: 0, scrollTo() {}, setTimeout, clearTimeout,
    customElements: { get: () => true },
    IntersectionObserver: class { observe() {} unobserve() {} takeRecords() { return []; } },
    DshTavern: { postMessage: raw => calls.push(JSON.parse(raw)) },
  };
  host.window = host;
  vm.runInNewContext(script, host);
  return { host, chat, calls };
}

async function withWindow(ids, nodes, history) {
  const { host, chat, calls } = canvas();
  const entries = nodes.map((node, i) => ({ node, mesid: i, name: 'C', html: '<p>text</p>' }));
  host.dsh.render(entries);
  let visits = 0;
  const messages = new Proxy(history, {
    get(rows, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) visits++;
      return Reflect.get(rows, key, receiver);
    },
  });
  const ready = host.dsh.scripts.ready();
  host.dsh.answer({ id: calls.find(c => c.method === 'snapshot').id, ok: true, result: { messages, variables: [] } });
  await ready;
  const check = () => assert.deepEqual(chat.children.map(row => Number(row.getAttribute('mesid'))), ids);
  check();
  const cold = visits;
  visits = 0;
  host.dsh.render(entries.map((e, i) => i === entries.length - 1 ? { ...e, html: '<p>edited</p>' } : e));
  check();
  return { cold, redrawn: visits };
}

const messages = length => Array.from({ length }, (_, i) => ({
  messageId: i, ref: { chatId: 'q', nodeId: 'n' + i }, swipes: [{ ref: { chatId: 'q', nodeId: 's' + i } }],
}));

test('numbering the latest visible window reads only those snapshot rows', async () => {
  const ids = Array.from({ length: 60 }, (_, j) => 440 + j);
  const nodes = ids.map((id, i) => (i === 12 ? 's' : 'n') + id);
  const counts = await withWindow(ids, nodes, messages(500));
  assert.ok(counts.cold <= ids.length, 'snapshot row reads on load: ' + counts.cold);
  assert.ok(counts.redrawn <= ids.length, 'snapshot row reads after editing one row: ' + counts.redrawn);
});

test('a noncontiguous or earlier window uses physical identity to assign floor numbers', async () => {
  await withWindow([40, 4, 99, 6], ['n40', 's4', 'n99', 'n6'], messages(100));
  await withWindow([0, 1, 2], ['n0', 'n1', 'n2'], messages(100));
});
