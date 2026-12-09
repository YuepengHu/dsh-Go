import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter_test/flutter_test.dart';

TavernCanvasEntry _row(int i, String html) =>
    TavernCanvasEntry(mesid: i + 40, nodeId: 'node-$i', name: i.isEven ? 'A' : 'B', html: html, isUser: i.isOdd);

String _render(List<TavernCanvasEntry> rows) => 'dsh.render(${tavernCanvasEntriesJs(rows)})';

void main() {
  test('a full canvas draw sends repeated long HTML once and the receiver sees ordinary rows', () async {
    final html = '<section title="茶">正文\n${List.filled(1024, '同').join()}</section>';
    final other = html.replaceFirst('茶', '夜');
    final rows = [_row(0, html), _row(1, '<p>short</p>'), _row(2, html), _row(3, other), _row(4, other)];
    final full = tavernCanvasJson(rows);
    final command = _render(rows);
    expect(utf8.encode(full).length - utf8.encode(command).length, greaterThan(2 * utf8.encode(html).length - 512));
    expect(jsonDecode(full), [for (final row in rows) row.toJson()]);
    const check = '''
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const {command, full} = JSON.parse(fs.readFileSync(0, 'utf8'));
let calls = 0;
const dsh = {render(rows) {
  assert.equal(this, dsh);
  assert.equal(JSON.stringify(rows), full);
  const original = rows[2].html;
  rows[0].html = 'changed by the receiver';
  assert.equal(rows[2].html, original);
  calls++;
}};
vm.runInNewContext(command, {dsh});
assert.equal(calls, 1);
''';
    final node = await Process.start('node', ['-e', check]);
    final errors = node.stderr.transform(utf8.decoder).join();
    node.stdin.write(jsonEncode({'command': command, 'full': full}));
    await node.stdin.close();
    expect(await node.exitCode, 0, reason: await errors);
  });

  test('short rows and different templates with equal lengths keep their ordinary commands', () {
    final long = List.filled(1024, 'a').join();
    for (final rows in <List<TavernCanvasEntry>>[
      [],
      [_row(0, long)],
      [_row(0, 'same'), _row(1, 'same')],
      [_row(0, long), _row(1, long.replaceFirst('a', 'b'))],
    ]) {
      expect(_render(rows), 'dsh.render(${tavernCanvasJson(rows)})');
    }
  });

  test('public updates keep ordinary JSON and preserve physical row moves', () {
    final html = List.filled(1024, 'x').join();
    final rows = [_row(0, html), _row(1, html)];
    expect(jsonDecode(tavernCanvasUpdate(null, rows)!), [for (final row in rows) row.toJson()]);
    expect(tavernCanvasUpdate(rows, rows), isNull);
    final renamed = TavernCanvasEntry(
      mesid: rows[1].mesid,
      nodeId: rows[1].nodeId,
      name: 'renamed',
      html: html,
      isUser: rows[1].isUser,
      isSystem: true,
    );
    expect(jsonDecode(tavernCanvasUpdate(rows, [renamed, rows[0]])!), {
      'length': 2,
      'changes': [
        [0, renamed.toJson()],
        [1, 0, rows[0].mesid],
      ],
    });
  });
}
