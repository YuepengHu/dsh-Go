import 'dart:io';
import 'dart:ui';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('display regex boundaries retain the shared pipeline behavior', () async {
    final dir = Directory.systemTemp.createTempSync('dsh-display-regex-boundaries-');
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
        'test/tavern/support/canvas_capture_trim_test.mjs',
        'test/tavern/support/canvas_regex_empty_test.mjs',
        'test/tavern/support/canvas_regex_pattern_test.mjs',
        'test/tavern/support/canvas_regex_newline_test.mjs',
        'test/tavern/support/canvas_regex_literal_newline_test.mjs',
      ],
      environment: {
        'DSH_CANVAS_PAGE': page.path,
        'DSH_EMPTY_REGEX_PAGE': page.path,
        'DSH_REGEX_PATTERN_PAGE': page.path,
        'DSH_REGEX_NEWLINE_PAGE': page.path,
        'DSH_REGEX_LITERAL_NEWLINE_PAGE': page.path,
      },
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });
}
