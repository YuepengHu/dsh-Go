import 'dart:io';
import 'dart:ui';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('saved front event methods keep their document lifetime under Node', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-front-event-methods-');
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
      ['--test', 'test/tavern/support/canvas_front_event_methods_test.mjs'],
      environment: {'DSH_FRONT_EVENT_METHODS_PAGE': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
