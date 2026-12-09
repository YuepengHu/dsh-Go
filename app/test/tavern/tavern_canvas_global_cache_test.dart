import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas_helpers.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('canvas global cache preserves initialization order and bundled interfaces', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-global-cache-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final file = File('${dir.path}/helpers.js')..writeAsStringSync(tavernCanvasHelpersJs(mvu: true));
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_global_cache_test.mjs'],
      environment: {'DSH_CANVAS_GLOBAL_HELPERS_JS': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
