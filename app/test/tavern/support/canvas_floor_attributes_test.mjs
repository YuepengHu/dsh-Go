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
  floorWrites = [];
  classList = { contains: () => false, toggle() {} };
  get firstChild() { return this.children[0]; }
  get firstElementChild() { return this.firstChild; }
  get lastElementChild() { return this.children.at(-1); }
  get nextElementSibling() {
    const siblings = this.parentNode.children;
    return siblings[siblings.indexOf(this) + 1];
  }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  setAttribute(k, v) {
    const value = String(v);
    if (k === 'mesid') this.floorWrites.push(value);
    this.attributes.set(k, value);
  }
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

const messages = Array.from({ length: 500 }, (_, i) => ({
  messageId: i, ref: { chatId: 'chat', nodeId: 'n' + i },
  swipes: [{ ref: { chatId: 'chat', nodeId: 's' + i } }],
}));
const entry = (node, mesid) => ({ node, mesid, name: 'C', html: '<p>story</p>' });

async function publish(page, rows) {
  const ready = page.host.dsh.scripts.ready();
  const call = page.calls.filter(c => c.method === 'snapshot').at(-1);
  page.host.dsh.answer({ id: call.id, ok: true, result: { messages: rows, variables: [], pathRevision: 'r', lastSeq: 0 } });
  await ready;
}

test('editing one window row leaves the published floor attributes of retained rows alone', async () => {
  const page = canvas();
  const list = Array.from({ length: 60 }, (_, i) => entry((i === 3 ? 's' : 'n') + (440 + i), i));
  page.host.dsh.render(list);
  await publish(page, messages);
  const kept = page.chat.children.slice(0, -1);
  for (const row of kept) row.floorWrites.length = 0;
  page.host.dsh.render([...list.slice(0, -1), { ...list.at(-1), html: '<p>edited</p>' }]);
  for (const [i, row] of kept.entries()) {
    assert.equal(page.chat.children[i], row);
    assert.equal(row.getAttribute('mesid'), String(440 + i));
  }
  assert.equal(kept.reduce((count, row) => count + row.floorWrites.length, 0), 0);
});

test('a row without a snapshot floor keeps its current window position until the path arrives', async () => {
  const page = canvas();
  page.host.dsh.render([entry('n499', 0)]);
  const row = page.chat.children[0];
  page.host.dsh.render([entry('pending', 0), entry('n499', 1)]);
  assert.equal(page.chat.children[1], row);
  assert.equal(row.getAttribute('mesid'), '1');
  await publish(page, messages);
  assert.equal(row.getAttribute('mesid'), '499');
  const pending = page.chat.children[0];
  page.host.dsh.render([entry('other', 0), entry('pending', 1), entry('n499', 2)]);
  assert.equal(page.chat.children[1], pending);
  assert.equal(pending.getAttribute('mesid'), '1');
  assert.equal(row.getAttribute('mesid'), '499');
});

test('an already numbered row falls back to the window when its physical node leaves the snapshot', async () => {
  const page = canvas();
  const list = [entry('n450', 0), entry('n451', 1)];
  page.host.dsh.render(list);
  await publish(page, messages);
  const row = page.chat.children[1];
  page.host.dsh.scripts.deliver({ kind: 'cache', seq: 1, delta: {
    baseRevision: 'different', newRevision: 'next', removedRefs: [], upsertMessages: [],
    indexChanges: {}, variables: [],
  } });
  await publish(page, messages.slice(0, 451));
  assert.equal(row.getAttribute('mesid'), '451');
  page.host.dsh.render(list);
  assert.equal(page.chat.children[1], row);
  assert.equal(row.getAttribute('mesid'), '1');
});
