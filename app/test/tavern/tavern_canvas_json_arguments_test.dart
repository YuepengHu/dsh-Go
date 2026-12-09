import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('native JSON arguments retain fields in the complete canvas (under Node)', () async {
    final values = jsonDecode(_values) as Map<String, dynamic>;
    final arguments = {
      for (final entry in values.entries) entry.key: tavernCanvasScriptValue(entry.value),
    };
    for (final entry in values.entries) {
      final json = jsonEncode(entry.value);
      if (!json.contains('"__proto__":')) {
        expect(arguments[entry.key], json, reason: entry.key);
      }
    }
    final dir = Directory.systemTemp.createTempSync('dsh-canvas-json-arguments-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final file = File('${dir.path}/input.json')
      ..writeAsStringSync(
        jsonEncode({
          'html': tavernCanvasDocument(
            text: const Color(0xff112233),
            accent: const Color(0xff445566),
            muted: const Color(0xff778899),
            quote: const Color(0xffaa5500),
            emphasis: const Color(0xff556677),
            userTint: const Color(0x22445566),
            fontSize: 15,
            lineHeight: 1.6,
            nonce: 'n0nce',
          ),
          'values': values,
          'arguments': arguments,
        }),
      );
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_json_arguments_test.mjs'],
      environment: {'DSH_CANVAS_JSON_ARGUMENTS': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}

// Shared JSON input for the actual Dart encoder and the JavaScript assertions.
const _values = r'''{
  "snapshot": {
    "id": 1,
    "ok": true,
    "result": {
      "lastSeq": 0,
      "pathRevision": "r1",
      "messages": [],
      "resourceRefs": {},
      "variables": [
        {
          "target": {
            "scope": "chat"
          },
          "version": "v1",
          "value": {
            "__proto__": "saved field",
            "row": {
              "__proto__": "nested field"
            },
            "ordinary": 17
          }
        }
      ]
    }
  },
  "emptySnapshot": {
    "id": 1,
    "ok": true,
    "result": {
      "lastSeq": 0,
      "pathRevision": "r1",
      "messages": [],
      "resourceRefs": {},
      "variables": [
        {
          "target": {
            "scope": "chat"
          },
          "version": "v1",
          "value": {}
        }
      ]
    }
  },
  "write": {
    "id": 2,
    "ok": true,
    "result": {
      "target": {
        "scope": "chat"
      },
      "version": "v2",
      "value": {
        "__proto__": "saved field",
        "row": {
          "__proto__": "nested field"
        },
        "ordinary": 17
      }
    }
  },
  "cache": {
    "kind": "cache",
    "seq": 1,
    "delta": {
      "baseRevision": "r1",
      "newRevision": "r1",
      "variables": [
        {
          "target": {
            "scope": "chat"
          },
          "version": "v2",
          "value": {
            "__proto__": "saved field",
            "row": {
              "__proto__": "nested field"
            },
            "ordinary": 17
          }
        }
      ]
    }
  },
  "control": [
    "普通 \"引号\"\\path\n下一行",
    0,
    false,
    null,
    {
      "x": [
        1,
        2
      ]
    }
  ],
  "error": {
    "id": 2,
    "ok": false,
    "error": {
      "code": "revisionConflict",
      "message": "值 \"旧\"\\路径\n冲突",
      "committed": false,
      "fieldPath": "expectedVersion"
    }
  }
}''';
