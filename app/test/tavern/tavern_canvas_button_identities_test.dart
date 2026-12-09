import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:dsh_app/tavern/tavern_script_wire.dart';
import 'package:dsh_tavern/dsh_tavern.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('script button names remain exact through append and event dispatch (under Node)', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-script-buttons-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final file = File('${dir.path}/canvas.html')
      ..writeAsStringSync(
        tavernCanvasDocument(
          text: const Color(0xff112233),
          accent: const Color(0xff112233),
          muted: const Color(0xff112233),
          quote: const Color(0xff112233),
          emphasis: const Color(0xff112233),
          userTint: const Color(0xff112233),
          fontSize: 15,
          lineHeight: 1.6,
          nonce: 'n0nce',
        ),
      );
    const owner = TavernScriptOwner(kind: TavernScriptOwnerKind.character, assetId: 'card', scriptId: 'buttons');
    final identity = jsonEncode({
      'owner': tavernScriptOwnerJson(owner),
      'key': tavernScriptKey(owner),
      'id': owner.scriptId,
    });
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_script_buttons_test.mjs', 'test/tavern/support/canvas_button_events_test.mjs'],
      environment: {
        'DSH_SCRIPT_BUTTON_PAGE': file.path,
        'DSH_BUTTON_EVENTS_PAGE': file.path,
        'DSH_SCRIPT_BUTTON_IDENTITY': identity,
        'DSH_BUTTON_EVENTS_IDENTITY': identity,
      },
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
