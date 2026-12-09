import 'dart:convert';
import 'dart:io';
import 'dart:ui';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:dsh_app/tavern/tavern_script_wire.dart';
import 'package:dsh_tavern/dsh_tavern.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('canvas event cleanup and selected front lifetimes stay bounded under Node', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-canvas-event-lifetimes-');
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
    const owner = TavernScriptOwner(kind: TavernScriptOwnerKind.character, assetId: 'card', scriptId: 'events');
    final identity = jsonEncode({
      'owner': tavernScriptOwnerJson(owner),
      'key': tavernScriptKey(owner),
      'id': owner.scriptId,
    });
    final result = await Process.run(
      'node',
      [
        '--test',
        'test/tavern/support/canvas_event_registry_test.mjs',
        'test/tavern/support/canvas_retired_front_test.mjs',
      ],
      environment: {
        'DSH_CANVAS_PAGE': file.path,
        'DSH_RETIRED_FRONT_PAGE': file.path,
        'DSH_RETIRED_FRONT_IDENTITY': identity,
      },
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
