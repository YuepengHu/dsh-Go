import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {replay} from './canvas_search_jump.mjs';

const html = fs.readFileSync(process.env.DSH_SEARCH_DOCUMENT, 'utf8');
const {page} = replay({html}).ready;
const target = 'line-39';
const paths = Array.from({length:81}, (_, i) => ({node:'line-'+i, mesid:i, name:'You', user:true, html:'Line '+i}));
const draw = rows => 'window.dsh&&dsh.render('+JSON.stringify(rows)+')';
const initial = [draw(paths.slice(0, 40)), 'window.dsh&&dsh.showMessage("line-39",1,'+page+',40,39,1)', {remember:target}];
const grow = newNode => draw(paths.map((r,i) => i === 39 ? {...r,node:newNode,html:'Edited by its author'} : r));
const run = (operations, node = target) => replay({html,operations,target:node});

test('a selected physical row survives a replacement element until its original mark expires', () => {
  const atEnd = run(initial);
  assert.equal(atEnd.y, 2036);
  assert.equal(atEnd.marked, true);
  const sequence = [...initial,{wait:1200},grow(target)];
  const shown = run(sequence);
  assert.equal(shown.replaced, true);
  assert.equal(shown.top, 386);
  assert.equal(shown.marked, true);
  assert.equal(shown.jumps.length, 1);
  assert.equal(run([...sequence,{wait:399}]).marked, true);
  assert.equal(run([...sequence,{wait:401}]).marked, false);
});

test('a different physical row at the selected index is not selected', () => {
  const other = 'alternate-39';
  const result = run([...initial,grow(other)],other);
  assert.equal(result.rows, 81);
  assert.equal(result.marked, false);
  assert.equal(result.visible, false);
  assert.equal(result.y, 4988);
  assert.deepEqual(result.jumps.map(m=>m.node),[target]);
});

test('editing the selected message does not reclaim a viewport the reader left', () => {
  const edited = run([...initial,{scroll:1756},grow(target)]);
  assert.equal(edited.replaced, true);
  assert.equal(edited.y, 1756);
  assert.equal(edited.visible, false);
  assert.equal(edited.jumps.length, 1);
});
