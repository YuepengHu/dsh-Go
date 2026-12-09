import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:dsh_app/tavern/tavern_island_story.dart';
import 'package:dsh_app/tavern/tavern_islands.dart';
import 'package:dsh_tavern/dsh_tavern.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

String _canvas({Map<String, Object?>? card}) => tavernCanvasDocument(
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
);

Future<void> _runNode(String name, String environment, Object input) async {
  final dir = Directory.systemTemp.createTempSync('dsh-display-macros-');
  addTearDown(() => dir.deleteSync(recursive: true));
  final file = File(dir.path + '/input')..writeAsStringSync(input is String ? input : jsonEncode(input));
  final result = await Process.run(
    'node', ['--test', 'test/tavern/support/' + name],
    environment: {environment: file.path},
  );
  expect(result.exitCode, 0, reason: result.stdout.toString() + '\n' + result.stderr.toString());
}

TavernScriptSnapshot _snapshot(bool? legacy) => TavernScriptSnapshot(
  context: const TavernScriptContext(
    id: 'island', engineEpoch: 'e', instanceId: 'macro-context', chatId: 'chat', characterId: 'card',
  ),
  engineEpoch: 'e',
  lastSeq: 1,
  pathRevision: 'r1',
  capabilities: TavernScriptCapabilities(adapterVersion: '', methods: {}, scopes: {}, hostAttached: false),
  messages: [
    TavernScriptMessage(
      messageId: 0,
      ref: const TavernScriptMessageRef(chatId: 'chat', nodeId: 'reply'),
      name: 'Saved speaker',
      role: TavernScriptRole.assistant,
      nativeRole: TavernRole.character,
      message: '1.25 1x25',
      swipeId: 0,
    ),
  ],
  variableSnapshots: [
    TavernVariableSnapshot(
      resolvedTarget: const TavernVariableTarget(scope: TavernVariableScope.chat, chatId: 'chat'),
      version: 'v1',
      value: {'code': 1.25},
    ),
  ],
  resourceRefs: {
    if (legacy != null) 'legacyRegexMacros': legacy,
    'regex': {
      'rules': [
        {
          'effective': true,
          'raw': {
            'placement': [2],
            'markdownOnly': true,
            'findRegex': r'/{{getvar::code}}/g',
            'replaceString': 'Y',
            'substituteRegex': 2,
          },
        },
      ],
    },
  },
);

void main() {
  test('canvas search macros use the selected regex mode (under Node)', () async {
    await _runNode('escaped_regex_macros_test.mjs', 'DSH_ESCAPED_REGEX_PAGE', _canvas());
  });

  test('canvas nickname and trim speaker remain separate (under Node)', () async {
    await _runNode('canvas_character_name_test.mjs', 'DSH_CHARACTER_NAME_PAGES', {
      'direct': _canvas(card: {'name': '林晚', 'nickname': '掌柜'}),
      'group': _canvas(),
    });
  });

  test('the island factory projects the captured formatter engine choice (under Node)', () async {
    final message = TavernMessage(
      nodeId: 'reply', text: '1.25 1x25', speaker: 'Saved speaker',
      role: TavernRole.character, at: DateTime.utc(2026),
    );
    final modes = <bool?>[false, true, false, null];
    final stories = [for (final mode in modes) TavernIslandStory.of(_snapshot(mode))];
    final projections = [
      for (final story in stories) story.forMessage(message, persona: 'Reader', chatId: 'chat', format: true)!,
    ];
    for (var i = 0; i < modes.length; i++) {
      final display = projections[i]['display']! as Map;
      expect(display['legacyRegexMacros'], modes[i]);
      expect(display.containsKey('legacyRegexMacros'), modes[i] != null);
      expect(stories[i].forMessage(message)!.containsKey('display'), isFalse);
      expect(projections[i]['name2'], 'Saved speaker');
    }
    final html = tavernIslandDocument(
      '<p>Local display</p>',
      text: const Color(0xff112233), accent: const Color(0xff445566), fontSize: 15,
      nonce: 'n0nce', page: 7, story: projections.first,
    );
    await _runNode('island_macro_context_test.mjs', 'DSH_ISLAND_MACRO_CONTEXT', {
      'html': html,
      'updates': [for (final projection in projections.skip(1)) tavernIslandStoryUpdateJs(7, projection)],
      'expected': ['Y 1x25', 'Y Y', 'Y 1x25', 'Y Y'],
    });
  });
}
