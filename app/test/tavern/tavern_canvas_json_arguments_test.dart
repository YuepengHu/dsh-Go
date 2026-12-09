import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:dsh_app/tavern/tavern_canvas_answer.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> _copy(Map<String, dynamic> value) => jsonDecode(jsonEncode(value)) as Map<String, dynamic>;

void main() {
  test('native JSON commands retain fields in the complete canvas (under Node)', () async {
    final values = jsonDecode(_values) as Map<String, dynamic>;
    final packed = _copy(values['snapshot'] as Map<String, dynamic>);
    final text = List.filled(96, 'Chapter ').join();
    packed['result']['variables'][0]['value'] = {'row': <String, Object?>{}};
    packed['result']['messages'] = [
      {
        'messageId': 0,
        'ref': {'chatId': 'chat-1', 'nodeId': 'n1'},
        'name': 'Speaker',
        'role': 'assistant',
        'hidden': false,
        'message': text,
        'data': {'__proto__': 'message field'},
        'extra': <String, Object?>{},
        'swipeId': 0,
        'swipes': [
          {
            'ref': {'chatId': 'chat-1', 'nodeId': 'n1'},
            'text': text,
            'data': {'__proto__': 'message field'},
            'info': <String, Object?>{},
          },
        ],
      },
    ];
    values['packedSnapshot'] = packed;
    final inserted = _copy(values['chainInsert'] as Map<String, dynamic>);
    final nestedRemoved = _copy(inserted);
    (nestedRemoved['row'] as Map<String, dynamic>).remove('__proto__');
    final rootRemoved = _copy(nestedRemoved)..remove('__proto__');
    final kept = [inserted, nestedRemoved, rootRemoved];
    for (var i = 0; i < kept.length; i++) {
      values['chain${i + 1}'] = {
        'id': i + 2,
        'ok': true,
        'result': {
          'target': {'scope': 'chat'},
          'version': 'v${i + 2}',
          'value': kept[i],
        },
      };
    }
    final replies = <String, Map<String, dynamic>>{
      for (final name in [
        'snapshot', 'emptySnapshot', 'packedSnapshot', 'write', 'error',
        'chain1', 'chain2', 'chain3',
      ])
        name: values[name] as Map<String, dynamic>,
      'control': {'id': 0, 'ok': true, 'result': values['control']},
    };
    final commands = {
      for (final entry in replies.entries)
        entry.key: tavernCanvasAnswerJs(
          ['snapshot', 'emptySnapshot', 'packedSnapshot'].contains(entry.key) ? 'snapshot' : 'replaceVariables',
          entry.value,
        ),
    };
    for (final name in ['emptySnapshot', 'control', 'error']) {
      expect(commands[name], 'window.dsh&&dsh.answer(${jsonEncode(replies[name])})', reason: name);
    }
    for (final page in [0, 1]) {
      String? command;
      final accepted = await tavernCanvasDeliver(
        page,
        values['cache'] as Map<String, dynamic>,
        evaluate: (value) async {
          command = value;
          return true;
        },
        current: () => true,
      );
      expect(accepted, isTrue);
      expect(command, isNotNull);
      commands[page == 0 ? 'cache' : 'staleCache'] = command!;
    }
    final dir = Directory.systemTemp.createTempSync('dsh-canvas-json-arguments-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final file = File('${dir.path}/input.json')
      ..writeAsStringSync(jsonEncode({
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
        'commands': commands,
      }));
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_json_arguments_test.mjs'],
      environment: {'DSH_CANVAS_JSON_ARGUMENTS': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}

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
  },
  "chainInsert": {
    "__proto__": "root",
    "constructor": 0,
    "row": {
      "__proto__": "nested",
      "toString": false
    },
    "list": [
      {
        "__proto__": "item",
        "kept": null
      }
    ]
  }
}''';
