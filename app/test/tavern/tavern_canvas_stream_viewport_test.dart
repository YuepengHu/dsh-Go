import 'dart:io';
import 'dart:ui';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('stream viewport changes preserve following and explicit reading recovery under Node', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-canvas-stream-viewport-');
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
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_stream_viewport_test.mjs'],
      environment: {'DSH_CANVAS_VIEWPORT': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
