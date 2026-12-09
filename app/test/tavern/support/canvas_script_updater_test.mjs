import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_SCRIPT_UPDATER_PAGE, 'utf8');
const identities = JSON.parse(process.env.DSH_SCRIPT_UPDATER_IDENTITIES);
const plain = value => JSON.parse(JSON.stringify(value));
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

// The parent installs every script through setScripts/startFrame. Each iframe
// has its own realm and runs the actual appended source as a module. DOM load
// and native replies are controlled; no caller stack or script index is supplied.
async function canvas() {
  assert.equal(typeof vm.SourceTextModule, 'function', 'Use --experimental-vm-modules');
  const tag = '<script nonce="n0nce">';
  const start = html.lastIndexOf(tag), end = html.lastIndexOf('</script></body>');
  assert.ok(start >= 0 && end > start, 'a complete generated canvas page is required');
  const code = html.slice(start + tag.length, end);
  const sent = [], records = [], installed = new Map();
  const stored = new Map(identities.map((identity, index) =>
    [identity.key, { marker: index === 0 ? 'A' : 'B', count: 0 }]));
  function installation(key) {
    if (!installed.has(key)) installed.set(key, deferred());
    return installed.get(key);
  }
  function childFor(frame) {
    const child = {};
    child.window = child;
    const context = vm.createContext(child);
    const record = { frame, child, context };
    records.push(record);
    child.document = { createElement: () => ({}), head: {
      appendChild(script) {
        record.source = script.textContent;
        try {
          assert.equal(script.type, 'module');
          // Deliberately omit identifier: only production supplies sourceURL.
          const module = new vm.SourceTextModule(script.textContent, { context });
          record.identifier = module.identifier;
          record.done = module.link(specifier => {
            assert.fail('Unexpected external dependency: ' + specifier);
          }).then(() => module.evaluate()).then(() => null, error => error);
        } catch (error) {
          record.done = Promise.resolve(error);
        }
        installation(frame.dataset.script).resolve(record);
      },
    } };
    return child;
  }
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
    appendChild(element) {
      element.remove(); this.children.push(element); element.parentNode = this;
      if (element.onload) queueMicrotask(() => element.onload());
      return element;
    }
    insertBefore(element) { return this.appendChild(element); }
    remove() {
      const children = this.parentNode?.children;
      if (children) children.splice(children.indexOf(this), 1);
      this.parentNode = null;
    }
    querySelectorAll() { return []; }
    querySelector() { return null; }
  }
  const body = new Element('body'), chat = new Element('div'); body.appendChild(chat);
  const document = { body, documentElement: new Element('html'),
    getElementById: id => id === 'chat' ? chat : null, querySelectorAll: () => [],
    createElement(tag) {
      const element = new Element(tag);
      if (tag === 'iframe') element.contentWindow = childFor(element);
      return element;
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
      else {
        assert.ok(['getVariables', 'replaceVariables'].includes(call.method), call.method);
        const identity = identities.find(value =>
          JSON.stringify(value.owner) === JSON.stringify(call.params.target.scriptOwner));
        assert.ok(identity, 'the native request names a known complete owner');
        assert.deepEqual(call.params.target, { scope: 'script', scriptOwner: identity.owner });
        if (call.method === 'replaceVariables') stored.set(identity.key, plain(call.params.value));
        result = { target: call.params.target, value: plain(stored.get(identity.key)),
          version: call.method === 'replaceVariables' ? 'v1' : 'v0' };
      }
      queueMicrotask(() => w.dsh.answer({ id: call.id, ok: true, result }));
    } },
  };
  w.window = w; vm.runInNewContext(code, w);
  await w.dsh.scripts.ready(); w.dsh.render([]);
  return {
    w, sent, records,
    script(identity, content) { return { ...identity, name: 'Variable updater', buttonList: [], content }; },
    setScripts(list) { w.dsh.setScripts(list); },
    installed(key) { return installation(key).promise; },
    async globalFrom(record, name) {
      return Promise.race([
        w.waitGlobalInitialized(name),
        record.done.then(error => {
          assert.equal(error, null, error?.stack);
          assert.fail('The module finished before publishing ' + name);
        }),
      ]);
    },
  };
}

const origin = [
  'window.seen = {calls:0};',
  'window.realmPromise = Promise;',
  'seen.id = getScriptId();',
  'seen.before = getVariables({type:"script"});',
  'window.readOwn = function(){return getVariables({type:"script"});};',
].join('\n');

function source(option, gated = false) {
  const updater = gated
    ? [
      '  value.count++;',
      '  const promise = new Promise(resolve => initializeGlobal("scriptUpdaterRelease", resolve));',
    ]
    : ['  const promise = Promise.resolve(Object.assign({}, value, {count:1}));'];
  return [
    origin,
    'try {',
    '  seen.result = await updateVariablesWith(function(value){',
    '    seen.calls++;',
    ...updater,
    '    seen.nativePromise = promise instanceof Promise;',
    '    return promise;',
    '  }, ' + JSON.stringify(option) + ');',
    '  seen.status = "fulfilled";',
    '} catch(error) {',
    '  seen.status = "rejected"; seen.error = {name:error.name,message:error.message};',
    '}',
  ].join('\n');
}

function checkOrigin(record, identity, marker, content) {
  assert.equal(record.source.startsWith(content + '\n//# sourceURL=dsh-script-'), true);
  assert.match(record.source, /\n\/\/# sourceURL=dsh-script-\d+\.js$/);
  assert.equal(record.identifier.startsWith('vm:module('), true);
  assert.equal(record.frame.isConnected, true);
  assert.equal(record.frame.dataset.script, identity.key);
  assert.equal(record.frame.style.display, 'none');
  assert.equal(record.child.seen.id, identity.id, 'the actual module must identify its own script');
  assert.deepEqual(plain(record.child.seen.before), { marker, count: 0 });
}

async function completed(record) {
  const error = await record.done;
  assert.equal(error, null, error?.stack);
}

function checkWrite(host, record, identity) {
  const seen = record.child.seen;
  assert.equal(seen.nativePromise, true);
  assert.equal(seen.calls, 1);
  assert.equal(seen.status, 'fulfilled', JSON.stringify(seen.error));
  assert.deepEqual(plain(seen.result), { marker: 'A', count: 1 });
  assert.deepEqual(plain(record.child.readOwn()), { marker: 'A', count: 1 });
  const writes = host.sent.filter(call => call.method === 'replaceVariables');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].params, {
    target: { scope: 'script', scriptOwner: identity.owner },
    value: { marker: 'A', count: 1 },
  });
}

for (const explicit of [false, true]) {
  test(explicit ? 'a unique explicit script id keeps its asynchronous write'
    : 'an implicit asynchronous updater writes the script it read', async () => {
    const host = await canvas(), identity = identities[0];
    const option = { type: 'script', ...(explicit ? { script_id: identity.id } : {}) };
    const content = source(option);
    host.setScripts([host.script(identity, content)]);
    const record = await host.installed(identity.key);
    await completed(record);
    checkOrigin(record, identity, 'A', content);
    assert.equal(host.records.length, 1);
    assert.equal(host.sent.filter(call => call.method === 'snapshot').length, 1);
    assert.equal(host.sent.filter(call => call.method === 'getVariables').length, 1);
    checkWrite(host, record, identity);
  });
}

test('a pending updater keeps the whole owner when another script shares its id', async () => {
  const host = await canvas(), [a, b] = identities;
  assert.equal(a.id, b.id);
  assert.notDeepEqual(a.owner, b.owner);
  assert.notEqual(a.key, b.key);
  const content = source({ type: 'script' }, true);
  const first = host.script(a, content);
  host.setScripts([first]);
  const record = await host.installed(a.key);
  const release = await host.globalFrom(record, 'scriptUpdaterRelease');
  checkOrigin(record, a, 'A', content);
  assert.equal(typeof release, 'function');
  assert.equal(host.sent.filter(call => call.method === 'replaceVariables').length, 0);
  host.setScripts([first, host.script(b, origin)]);
  const other = await host.installed(b.key);
  await completed(other);
  checkOrigin(other, b, 'B', origin);
  assert.equal(host.records.length, 2);
  assert.strictEqual(await host.installed(a.key), record, 'A must not restart');
  assert.notStrictEqual(record.context, other.context);
  assert.notStrictEqual(record.child.realmPromise, other.child.realmPromise);
  assert.notEqual(record.source.split('sourceURL=')[1], other.source.split('sourceURL=')[1]);
  release(); // undefined keeps the value already changed by A's updater.
  await completed(record);
  checkWrite(host, record, a);
  assert.deepEqual(plain(other.child.readOwn()), { marker: 'B', count: 0 });
  assert.equal(host.sent.filter(call => call.method === 'snapshot').length, 1);
  assert.equal(host.sent.filter(call => call.method === 'getVariables').length, 2);
});
