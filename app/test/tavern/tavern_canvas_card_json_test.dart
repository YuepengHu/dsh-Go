import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

String _canvas(Map<String, Object?>? card, {bool noScripts = false, bool offline = false}) =>
    tavernCanvasDocument(
      text: const Color(0xff112233),
      accent: const Color(0xff445566),
      muted: const Color(0xff778899),
      quote: const Color(0xffaa5500),
      emphasis: const Color(0xff556677),
      userTint: const Color(0x22445566),
      fontSize: 15,
      lineHeight: 1.6,
      nonce: 'n0nce',
      card: card,
      characterId: card == null ? null : 'card-1',
      noScripts: noScripts,
      offline: offline,
    );

void main() {
  test('the initial canvas card retains JSON fields (under Node)', () async {
    final cards = jsonDecode(_cards) as Map<String, dynamic>;
    final fields = cards['fields'] as Map<String, dynamic>;
    final ordinary = cards['ordinary'] as Map<String, dynamic>;
    final pages = {
      'fields': _canvas(fields),
      'ordinary': _canvas(ordinary),
      'offline': _canvas(fields, offline: true),
      'noScripts': _canvas(fields, noScripts: true),
      'empty': _canvas(null),
    };
    final ordinaryDeclaration =
        'var card=${jsonEncode(ordinary).replaceAll('<', r'\u003c')},cardId="card-1";';
    expect(pages['ordinary'], contains(ordinaryDeclaration));
    final dir = Directory.systemTemp.createTempSync('dsh-canvas-card-json-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final input = File('${dir.path}/input.json')
      ..writeAsStringSync(jsonEncode({
        'cards': cards,
        'pages': pages,
        'ordinaryDeclaration': ordinaryDeclaration,
      }));
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_card_json_test.mjs'],
      environment: {'DSH_CANVAS_CARD_JSON': input.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}

const _cards = r'''{
  "fields": {
    "name": "林晚",
    "__proto__": "card field",
    "description": "First </script><!--<script> \"quoted\" \\path\nnext \\u003c",
    "extensions": {
      "__proto__": "saved field",
      "row": {"__proto__": "nested field", "label": "original"},
      "ordinary": 17
    }
  },
  "ordinary": {
    "name": "林晚",
    "description": "店主</script>",
    "extensions": {
      "items": [0, false, null, "普通"],
      "literal": "\"__proto__\": is text"
    }
  }
}''';
