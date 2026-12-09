import 'dart:convert';
import 'dart:io';
import 'dart:ui';

import 'package:dsh_app/tavern/tavern_island_story.dart';
import 'package:dsh_app/tavern/tavern_islands.dart';
import 'package:dsh_tavern/dsh_tavern.dart';
import 'package:flutter_test/flutter_test.dart';

TavernScriptSnapshot _snapshot(String? cardName, {int score = 7}) => TavernScriptSnapshot(
  context: const TavernScriptContext(id: 'island', engineEpoch: 'e', instanceId: 'island', chatId: 'chat', characterId: 'hero'),
  engineEpoch: 'e',
  lastSeq: 1,
  pathRevision: 'p',
  messages: [
    TavernScriptMessage(
      messageId: 0,
      ref: const TavernScriptMessageRef(chatId: 'chat', nodeId: 'n0'),
      name: 'Saved',
      role: TavernScriptRole.assistant,
      nativeRole: TavernRole.character,
      message: 'Saved words',
      hasData: true,
      rawData: {'score': score},
    ),
  ],
  resourceRefs: {
    if (cardName != null) 'characterData': {'characterId': 'hero', 'data': {'name': cardName}},
  },
  capabilities: TavernScriptCapabilities(adapterVersion: 'test', methods: {}, scopes: {}, hostAttached: false),
);

Map<String, Object?> _story(String? name, {int score = 7}) => TavernIslandStory.of(_snapshot(name, score: score)).forMessage(
  TavernMessage(nodeId: 'n0', role: TavernRole.character, speaker: 'Saved', text: 'Saved words', at: DateTime.utc(2026)),
  persona: 'User',
  chatId: 'chat',
  format: true,
)!;

void main() {
  test('the generated island keeps current card names distinct from saved authors', () async {
    final stories = {
      'initial': _story('Current'),
      'rename': _story('New </script> "角色"'),
      'empty': _story(''),
      'missing': _story(null),
      'same': _story('Saved'),
      'dataChanged': _story('Saved', score: 8),
      'stale': _story('Stale'),
    };
    final input = {
      'stories': stories,
      'html': tavernIslandDocument(
        '<p>Fixture</p>',
        text: const Color(0xff112233),
        accent: const Color(0xff112233),
        fontSize: 15,
        nonce: 'card-name',
        page: 7,
        story: stories['initial'],
      ),
      'commands': {
        for (final entry in stories.entries)
          if (entry.key != 'initial') entry.key: tavernIslandStoryUpdateJs(entry.key == 'stale' ? 6 : 7, entry.value),
      },
    };
    final dir = Directory.systemTemp.createTempSync('dsh-island-card-name-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final file = File('${dir.path}/input.json')..writeAsStringSync(jsonEncode(input));
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/island_current_card_name_test.mjs'],
      environment: {'DSH_ISLAND_CARD_NAME_INPUT': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
