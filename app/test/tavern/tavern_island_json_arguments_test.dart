import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_islands.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('island story arguments preserve JSON data (under Node)', () async {
    const note = '</script> "quoted" \\path\nnext line';
    Map<String, Object?> data(String label, {required bool own}) => {
      'label': label,
      if (own) '__proto__': label,
      'row': {'note': note, if (own) '__proto__': 'nested-$label'},
      'list': [
        {'value': false, if (own) '__proto__': 'item-$label'},
      ],
      'zero': 0,
      'empty': null,
    };
    Map<String, Object?> story(String label, {required bool own}) => {
      'messageId': 0,
      'last': 0,
      'data': data(label, own: own),
      'latest': data(label, own: own),
      'chat': data(label, own: own),
      'global': <String, Object?>{},
      'character': <String, Object?>{},
      'name1': 'User',
      'name2': 'Card',
      'chatId': 'json-arguments',
      'floors': {
        '0': {
          'message_id': 0,
          'name': 'Card',
          'role': 'assistant',
          'message': 'Ordinary status',
          'data': data(label, own: own),
          'swipe_id': 0,
        },
      },
    };
    String page(Map<String, Object?> value, {bool noScripts = false, bool offline = false}) => tavernIslandDocument(
      '<p id="output">waiting</p>',
      text: const Color(0xff112233),
      accent: const Color(0xff445566),
      fontSize: 15,
      nonce: 'n0nce',
      page: 7,
      noScripts: noScripts,
      offline: offline,
      libraries: const ['window.fixtureLibrary = true;'],
      story: value,
    );
    final ordinary = story('ordinary', own: false);
    final initial = story('initial', own: true);
    final updated = story('updated', own: true);
    final ordinaryNext = story('ordinary-next', own: false);
    final ordinaryHtml = page(ordinary);
    final ordinaryCommand = tavernIslandStoryUpdateJs(7, ordinaryNext);
    // Ordinary inputs keep their original parameter bytes.
    expect(ordinaryHtml, contains('var dshStory=${jsonEncode(ordinary).replaceAll('<', r'\u003c')};'));
    expect(
      ordinaryCommand,
      'window.dshIslandPage===7&&window.dshStoryUpdate&&dshStoryUpdate(${jsonEncode(ordinaryNext)});',
    );
    final quiet = page(initial, noScripts: true);
    expect(quiet, isNot(contains('var dshStory=')));
    expect(quiet, isNot(contains('fixtureLibrary')));
    expect(quiet, contains("script-src 'nonce-n0nce'"));
    expect(quiet, contains("script-src-attr 'none'"));
    final offline = page(ordinary, offline: true);
    expect(offline, contains("default-src 'none'"));
    expect(offline, contains("script-src 'unsafe-inline' 'unsafe-eval'"));
    final input = {
      'initial': {'html': page(initial), 'value': initial['chat']},
      'update': {'html': ordinaryHtml, 'command': tavernIslandStoryUpdateJs(7, updated), 'value': updated['chat']},
      'ordinary': {
        'html': ordinaryHtml,
        'command': ordinaryCommand,
        'initial': ordinary['chat'],
        'updated': ordinaryNext['chat'],
      },
      'quiet': quiet,
      'offline': {'html': offline, 'value': ordinary['chat']},
    };
    final dir = Directory.systemTemp.createTempSync('dsh-island-json-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final file = File('${dir.path}/input.json')..writeAsStringSync(jsonEncode(input));
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/island_json_arguments_test.mjs'],
      environment: {'DSH_ISLAND_JSON_INPUT': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
