import 'dart:io';
import 'dart:ui';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('canvas message reads retain identity and mutable value boundaries', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-canvas-message-reads-');
    addTearDown(() => dir.deleteSync(recursive: true));
    const color = Color(0xff112233);
    final page = File('${dir.path}/canvas.html')
      ..writeAsStringSync(
        tavernCanvasDocument(
          text: color,
          accent: color,
          muted: color,
          quote: color,
          emphasis: color,
          userTint: color,
          fontSize: 15,
          lineHeight: 1.6,
          nonce: 'n0nce',
        ),
      );
    final result = await Process.run(
      'node',
      [
        '--test',
        'test/tavern/support/canvas_floor_hint_test.mjs',
        'test/tavern/support/canvas_chat_message_text_test.mjs',
        'test/tavern/support/canvas_window_floors_test.mjs',
        'test/tavern/support/canvas_message_macro_reads_test.mjs',
      ],
      environment: {'DSH_CANVAS_PAGE': page.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
