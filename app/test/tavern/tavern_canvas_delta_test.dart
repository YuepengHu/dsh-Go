import 'dart:convert';
import 'dart:io';
import 'dart:ui';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter_test/flutter_test.dart';

TavernCanvasEntry entry(int number, {String? html, int? floor, String? name}) => TavernCanvasEntry(
  mesid: floor ?? number,
  nodeId: 'node-$number',
  name: name ?? '讲述者',
  html: html ?? '<p>$number</p>',
);

void main() {
  test('changed rows can reuse long HTML before an ordinary delta receiver sees them', () async {
    final html = '<section title="茶">\n${'同' * 1024}</section>';
    final other = html.replaceFirst('茶', '夜');
    final old = [entry(2), entry(3), entry(4), entry(5)];
    final next = [
      entry(10, html: html),
      entry(2, floor: 1),
      entry(11, html: html),
      entry(12, html: other),
      entry(13, html: other),
      entry(3, floor: 5),
    ];
    final json = tavernCanvasUpdate(old, next)!;
    final js = tavernCanvasUpdateJs(old, next)!;
    expect(jsonDecode(json)['changes'], hasLength(6));
    expect(utf8.encode(json).length - utf8.encode(js).length, greaterThan(2 * utf8.encode(html).length - 512));
    const check = r'''
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const {json, js} = JSON.parse(fs.readFileSync(0, 'utf8'));
const dsh = {render(p) {
  assert.equal(this, dsh);
  assert.equal(JSON.stringify(p), json);
  const c = p.changes, first = c[0][1].html, other = c[3][1].html;
  c[0][1].html = 'external change';
  assert.equal(c[2][1].html, first);
  c[4][1].html = 'another edit';
  assert.equal(c[3][1].html, other);
  return p;
}};
const ctx = vm.createContext({dsh});
const one = vm.runInContext('dsh.render(' + js + ')', ctx);
const two = vm.runInContext('dsh.render(' + js + ')', ctx);
assert.notEqual(one.changes[2][1], two.changes[2][1]);
''';
    final node = await Process.start('node', ['-e', check]);
    final errors = node.stderr.transform(utf8.decoder).join();
    node.stdin.write(jsonEncode({'json': json, 'js': js}));
    await node.stdin.close();
    expect(await node.exitCode, 0, reason: await errors);
  });

  test('unchanged, short, unique and position-only deltas keep their original form', () {
    final old = [entry(1), entry(2)];
    final long = 'a' * 1024;
    for (final next in <List<TavernCanvasEntry>>[
      old,
      [],
      [entry(1, html: 's'), entry(2, html: 's')],
      [entry(1, html: long), entry(2, html: long.replaceFirst('a', 'b'))],
      [entry(2, floor: 0), entry(1, floor: 1)],
    ]) {
      expect(tavernCanvasUpdateJs(old, next), tavernCanvasUpdate(old, next));
    }
    expect(tavernCanvasUpdateJs(null, old), tavernCanvasJson(old));
  });


  test('HTML sources use change positions after moves and unchanged rows', () async {
    final old = List.generate(6, (i) => entry(i));
    final html = '<article>${'x' * 1024}</article>';
    final next = [
      entry(1, floor: 0),
      entry(0, floor: 1),
      entry(2),
      entry(10, floor: 3, html: html),
      entry(4),
      entry(11, floor: 5, html: html),
    ];
    final json = tavernCanvasUpdate(old, next)!;
    final js = tavernCanvasUpdateJs(old, next)!;
    const check = r'''
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const {json, js} = JSON.parse(fs.readFileSync(0, 'utf8'));
const packet = vm.runInNewContext('(' + js + ')');
assert.equal(JSON.stringify(packet), json);
assert.equal(packet.changes.length, 4);
assert.equal(packet.changes[2][0], 3);
assert.equal(packet.changes[3][0], 5);
const retained = packet.changes[3][1].html;
packet.changes[2][1].html = 'receiver edit';
assert.equal(packet.changes[3][1].html, retained);
''';
    final node = await Process.start('node', ['-e', check]);
    final errors = node.stderr.transform(utf8.decoder).join();
    node.stdin.write(jsonEncode({'json': json, 'js': js}));
    await node.stdin.close();
    expect(await node.exitCode, 0, reason: await errors);
  });

  test('only an affirmative WebView result acknowledges a canvas update', () {
    for (final result in <Object>[true, 'true']) {
      expect(tavernCanvasAcknowledged(result), isTrue);
    }
    for (final result in <Object>[false, 'false', '', 1]) {
      expect(tavernCanvasAcknowledged(result), isFalse);
    }
  });

  test('appending or editing one floor sends only that floor across the bridge', () {
    final history = List.generate(500, (i) => entry(i, html: '段落$i${'文' * 400}'));
    final next = [...history, entry(500, html: '<p>最后一行</p>')];
    int bytes(String s) => utf8.encode('!!window.dsh&&dsh.page===1&&(dsh.render($s),true)').length;
    final full = tavernCanvasUpdate(null, next)!;
    final append = tavernCanvasUpdate(history, next)!;
    expect(tavernCanvasUpdate(next, List.of(next)), isNull);
    expect(bytes(append), lessThan(200));
    expect(bytes(full), greaterThan(600000));
    expect(append, isNot(contains('段落')));
    final edited = [...next]..[250] = entry(250, html: '<p>改</p>');
    expect(bytes(tavernCanvasUpdate(next, edited)!), lessThan(200));
  });

  test('the page applies successive positional changes and preserves untouched card DOM', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-canvas-delta-');
    addTearDown(() => dir.deleteSync(recursive: true));
    const color = Color(0xff112233);
    final page = tavernCanvasDocument(
      text: color,
      accent: color,
      muted: color,
      quote: color,
      emphasis: color,
      userTint: color,
      fontSize: 15,
      lineHeight: 1.6,
      nonce: 'test',
      noScripts: true,
    );
    final states = [
      [entry(11), entry(12), entry(13)],
      [entry(11), entry(12), entry(13), entry(14)],
      [entry(13, floor: 4), entry(12, html: '<p>改</p>'), entry(11, floor: 6)],
      [entry(13, floor: 4), entry(11, floor: 5, name: '另一人')],
      <TavernCanvasEntry>[],
      [entry(0, html: '<p>新路</p>')],
    ];
    final data = File('${dir.path}/page.json')
      ..writeAsStringSync(
        jsonEncode({
          'page': page,
          'updates': [
            for (var i = 0; i < states.length; i++)
              jsonDecode(tavernCanvasUpdate(i == 0 ? null : states[i - 1], states[i])!),
          ],
          'expected': [
            for (final list in states) [for (final e in list) e.toJson()],
          ],
        }),
      );
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_delta_test.mjs'],
      environment: {'DSH_CANVAS_DELTA': data.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
