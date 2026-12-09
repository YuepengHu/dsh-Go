import 'package:dsh_app/tavern/tavern_islands.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  for (final (name, script, readsStory) in [
    (
      'a script src immediately after the tag slash',
      '<script/src="https://example.invalid/card.js"></script>',
      true,
    ),
    (
      'a script src immediately after a quoted attribute',
      '<script type="module"src="https://example.invalid/card.js"></script>',
      true,
    ),
    (
      'a script src separated by ordinary whitespace',
      '<script src="https://example.invalid/card.js"></script>',
      true,
    ),
    (
      'src text only inside a script title',
      '<script title="src=https://example.invalid/card.js"></script>',
      false,
    ),
  ]) {
    test('$name keeps the external script preparation contract', () {
      final html = '<html><head>$script</head><body></body></html>';
      expect(tavernIslandHasScript(html), isTrue);
      expect(tavernIslandFormatsMessages(html), readsStory);
      expect(tavernIslandReadsStory(html), readsStory);
    });
  }
}
