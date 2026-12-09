import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

assert.ok(process.env.DSH_CANVAS_CARD_JSON, 'the Dart wrapper supplies complete generated pages');
const input = JSON.parse(fs.readFileSync(process.env.DSH_CANVAS_CARD_JSON, 'utf8'));
const copy = value => JSON.parse(JSON.stringify(value));

function declaration(html) {
  const match = html.match(/^  var card=.*?,cardId=.*?;$/m);
  assert.ok(match, 'the complete page has its initial card declaration');
  return match[0].trim();
}

function boot(html) {
  const marker = '<script nonce="n0nce">';
  assert.equal(html.split(marker).length, 2, 'one built-in script and no extra library are needed');
  const start = html.indexOf(marker) + marker.length;
  const end = html.lastIndexOf('</script></body>');
  assert.ok(end > start);
  const packets = [];
  const chat = {children: [], addEventListener() {}, querySelectorAll: () => []};
  const w = {
    setTimeout, clearTimeout, addEventListener() {},
    customElements: {get: () => true},
    IntersectionObserver: class {},
    document: {getElementById: () => chat, querySelectorAll: () => []},
    DshTavern: {postMessage: text => packets.push(JSON.parse(text))},
  };
  w.window = w;
  vm.createContext(w);
  vm.runInContext(html.slice(start, end), w);
  return {w, packets};
}

async function readCard(html, expected) {
  const {w, packets} = boot(html);
  const character = await w.getCharacter();
  const data = await w.getCharData('card-1');
  assert.equal(w.getCurrentCharacterName(), expected.name);
  assert.equal(w.getCurrentCharacterId(), 'card-1');
  assert.deepEqual(copy(character.extensions), expected.extensions);
  assert.equal(character.description, expected.description);
  assert.deepEqual(copy(data.data), expected);
  assert.equal(packets.filter(packet => packet.type === 'call').length, 0,
    'the initial card is available without a snapshot or native request');
  return {w, character, data, packets};
}

test('initial card fields and script delimiters survive both public card getters', async () => {
  const html = input.pages.fields;
  const expected = input.cards.fields;
  assert.equal(declaration(html).includes('<'), false,
    'the initial card expression keeps every less-than sign escaped');
  const {w, character, data} = await readCard(html, expected);
  assert.ok(Object.hasOwn(character.extensions, '__proto__'));
  assert.ok(Object.hasOwn(character.extensions.row, '__proto__'));
  assert.ok(Object.hasOwn(data.data, '__proto__'));
  character.extensions.__proto__ = 'caller edit';
  character.extensions.row.label = 'caller edit';
  data.data.description = 'caller edit';
  assert.deepEqual(copy((await w.getCharacter()).extensions), expected.extensions);
  assert.deepEqual(copy((await w.getCharData()).data), expected);
});

test('ordinary card expressions retain their original bytes and values', async () => {
  assert.equal(declaration(input.pages.ordinary), input.ordinaryDeclaration);
  assert.equal(declaration(input.pages.ordinary).includes('<'), false);
  await readCard(input.pages.ordinary, input.cards.ordinary);
});

test('disabled scripts and absent cards retain the no-card behavior', async () => {
  for (const name of ['noScripts', 'empty']) {
    const html = input.pages[name];
    assert.equal(declaration(html), 'var card=null,cardId=null;');
    if (name === 'noScripts') assert.ok(html.includes('var runScripts=false'));
    const {w, packets} = boot(html);
    assert.equal(w.getCurrentCharacterName(), null);
    assert.equal(w.getCurrentCharacterId(), null);
    assert.equal(await w.getCharData(), null);
    await assert.rejects(w.getCharacter(), /No such character here/);
    assert.equal(packets.filter(packet => packet.type === 'call').length, 0);
  }
});

test('offline configuration keeps the same local initial-card reads', async () => {
  const html = input.pages.offline;
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(html.includes("script-src 'unsafe-inline' 'unsafe-eval'"));
  assert.ok(html.includes('var runScripts=true'));
  assert.equal(declaration(html), declaration(input.pages.fields));
  await readCard(html, input.cards.fields);
});
