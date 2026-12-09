import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:dsh_app/tavern/tavern_script_wire.dart';
import 'package:dsh_tavern/dsh_tavern.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('script updaters retain their resolved owners (under Node)', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-script-updater-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final page = File('${dir.path}/canvas.html')
      ..writeAsStringSync(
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
        ),
      );
    const owners = [
      TavernScriptOwner(kind: TavernScriptOwnerKind.global, assetId: null, scriptId: 'updater'),
      TavernScriptOwner(kind: TavernScriptOwnerKind.preset, assetId: 'preset', scriptId: 'updater'),
    ];
    final result = await Process.run(
      'node',
      ['--experimental-vm-modules', '--test', 'test/tavern/support/canvas_script_updater_test.mjs'],
      environment: {
        'DSH_SCRIPT_UPDATER_PAGE': page.path,
        'DSH_SCRIPT_UPDATER_IDENTITIES': jsonEncode([
          for (final owner in owners)
            {
              'owner': tavernScriptOwnerJson(owner),
              'key': tavernScriptKey(owner),
              'id': owner.scriptId,
            },
        ]),
      },
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
