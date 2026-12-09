import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas_frames.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('front viewport conversion preserves direct non-ASCII names', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-viewport-identifiers-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final file = File('${dir.path}/frames.js')
      ..writeAsStringSync(tavernCanvasFramesJs);
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_viewport_identifiers_test.mjs'],
      environment: {'DSH_VIEWPORT_IDENTIFIERS_JS': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
