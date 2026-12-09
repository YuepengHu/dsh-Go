import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(process.env.DSH_CANVAS_PAGE, 'utf8');
const tag = '<script nonce="n0nce">';
const script = html.slice(html.lastIndexOf(tag) + tag.length, html.lastIndexOf('</script></body>'));

function openCanvas() {
  const page = vm.createContext({
    document: {
      getElementById: () => ({ addEventListener() {} }),
      querySelectorAll: () => [],
    },
    customElements: { get: () => true },
    IntersectionObserver: class {},
    setTimeout, clearTimeout,
  });
  page.window = page;
  vm.runInContext(script, page);
  return page;
}

// Count the handler lists filtered by a public cleanup call, including empty lists.
function cleanupWork(page) {
  return vm.runInContext(`(function(){
    const filter = Array.prototype.filter;
    let lists = 0;
    Array.prototype.filter = function(...args) { lists++; return filter.apply(this, args); };
    try { eventClearListener(function unused() {}); return lists; }
    finally { Array.prototype.filter = filter; }
  })()`, page);
}

test('unknown, consumed, and stopped event names add no work to later cleanup', async () => {
  const page = openCanvas();
  let kept = 0, once = 0;
  page.eventOn('persistent', () => { kept++; });
  const baseline = cleanupWork(page);
  for (let i = 0; i < 120; i++) {
    const name = 'card_choice_' + i;
    switch (i % 4) {
      case 0:
        await page.eventEmit(name);
        break;
      case 1:
        page.eventOnce(name, () => { once++; });
        await page.eventEmit(name);
        await page.eventEmit(name);
        break;
      case 2:
        page.eventOn(name, () => assert.fail('a stopped listener ran')).stop();
        await page.eventEmit(name);
        break;
      case 3:
        page.eventRemoveListener(name, () => {});
        page.eventClearEvent(name);
        break;
    }
  }
  assert.equal(once, 30);
  assert.equal(cleanupWork(page), baseline);
  await page.eventEmit('persistent');
  assert.equal(kept, 1);
  page.eventClearAll();
  await page.eventEmit('persistent');
  assert.equal(kept, 1);
});

test('dispatch snapshots its listeners, and a one-shot may register a new listener under the same name', async () => {
  const page = openCanvas();
  const trace = [];
  const second = () => trace.push('second');
  const replacement = () => trace.push('replacement');
  page.eventOnce('turn', () => {
    trace.push('once');
    page.eventRemoveListener('turn', second);
    page.eventOn('turn', replacement);
    page.eventEmitAndWait('turn');
  });
  page.eventOn('turn', second);
  await page.eventEmit('turn');
  assert.deepEqual(trace, ['once', 'replacement', 'second']);
  await page.eventEmit('turn');
  assert.deepEqual(trace, ['once', 'replacement', 'second', 'replacement']);
});
