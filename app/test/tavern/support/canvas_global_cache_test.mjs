// Runs the global-publication portion of the production helper output.
// The window, document, caller and native answer are controlled objects.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const output = readFileSync(process.env.DSH_CANVAS_GLOBAL_HELPERS_JS, 'utf8');
const prefix = output.match(/^var mvuWanted=true;/)?.[0];
assert.ok(prefix, 'the Dart wrapper enables the production MVU start path');
const start = output.indexOf('  function share(name,f)');
const end = output.indexOf("  // An MVU event's answer carries", start);
assert.ok(start >= 0 && end > start, 'the contiguous publication/start portion exists');
const publication = output.slice(start, end);

function helpers() {
  const calls = [];
  const window = { z: { bundled: 'z' }, YAML: { bundled: 'YAML' } };
  const context = {
    window,
    document: { querySelectorAll: () => [] },
    dsh: { scripts: {} },
    shared: [],
    activeFront: null,
    callerScript: () => null,
    ask: (method, options) => {
      calls.push([method, JSON.parse(JSON.stringify(options))]);
      return Promise.resolve({ issues: [] });
    },
  };
  vm.createContext(context);
  vm.runInContext(prefix + publication, context);
  return { context, window, calls };
}

for (const name of ['CardState', '__proto__']) {
  test('canvas global cache keeps ' + name + ' published values across later initialization', async () => {
    const { window } = helpers();
    const early = window.waitGlobalInitialized(name);
    assert.equal(window.initializeGlobal(name, 7), undefined);
    assert.equal(await early, 7);

    const late = window.waitGlobalInitialized(name);
    assert.equal(window.initializeGlobal(name, 11), undefined);
    // Assert this before creating another wait: the old special-name cache
    // returns 11 here, so its failure does not wait for a third publication.
    assert.equal(await late, 7);
    assert.equal(await window.waitGlobalInitialized(name), 11);
    assert.equal(await early, 7);
  });
}

test('canvas global cache preserves z, YAML and the production Mvu publication', async () => {
  const { context, window, calls } = helpers();
  assert.equal(await window.waitGlobalInitialized('z'), window.z);
  assert.equal(await window.waitGlobalInitialized('YAML'), window.YAML);
  await context.mvuStart();
  assert.deepEqual(calls, [['setMvuEnabled', { enabled: true }]]);
  assert.equal(await window.waitGlobalInitialized('Mvu'), context.Mvu);
  assert.equal(window.Mvu, context.Mvu);
});
