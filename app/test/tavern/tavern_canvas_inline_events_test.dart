import 'dart:io';
import 'dart:ui';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('inline event listeners follow the lifetime of their displayed message body', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-canvas-inline-events-');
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
      ['--test', 'test/tavern/support/canvas_inline_events_test.mjs'],
      environment: {'DSH_INLINE_EVENTS_PAGE': page.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
