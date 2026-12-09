import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  for (final suite in const [
    'canvas_variable_alias_test.mjs',
    'canvas_async_message_update_test.mjs',
    'canvas_async_version_test.mjs',
    'canvas_pending_cache_test.mjs',
    'canvas_variable_path_test.mjs',
  ]) {
    test('canvas variable consistency: $suite (under Node)', () async {
      final dir = Directory.systemTemp.createTempSync('dsh-variable-consistency-');
      addTearDown(() => dir.deleteSync(recursive: true));
      final file = File('${dir.path}/canvas.html')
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
            card: suite == 'canvas_variable_path_test.mjs'
                ? const {
                    'extensions': {
                      'dshgo': {
                        'mvu': {'enabled': true},
                      },
                    },
                  }
                : null,
          ),
        );
      final result = await Process.run(
        'node',
        ['--test', 'test/tavern/support/$suite'],
        environment: {
          'DSH_CANVAS_PAGE': file.path,
          'DSH_VARIABLE_PATH_PAGE': file.path,
        },
      );
      expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
    });
  }
}
