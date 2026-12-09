import 'package:dsh_app/tavern/tavern_islands.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('adjacent event attributes select the story and optional libraries', () {
    for (final html in [
      '<svg/onload="getVariables(); YAML.parse(this.textContent); z.string()"></svg>',
      '<button title="x"onclick="getVariables(); YAML.parse(this.textContent); z.string()">Read</button>',
    ]) {
      expect(tavernIslandHasScript(html), isTrue, reason: html);
      expect(tavernIslandReadsStory(html), isTrue, reason: html);
      expect(tavernIslandOptionalLibraries(html), (zod: true, yaml: true), reason: html);
      expect(tavernIslandFormatsMessages(html), isFalse, reason: html);
    }
  });

  test('an ordinary handler does not hide an earlier adjacent handler', () {
    const html =
        '<button title="x"onclick="getVariables(); formatAsDisplayedMessage(this.textContent); '
        'YAML.parse(this.textContent)">Read</button><button onclick="void 0">Other</button>';
    expect(tavernIslandHasScript(html), isTrue);
    expect(tavernIslandReadsStory(html), isTrue);
    expect(tavernIslandOptionalLibraries(html), (zod: false, yaml: true));
    expect(tavernIslandFormatsMessages(html), isTrue);
  });

  test('handler-like data does not become an event attribute', () {
    for (final html in [
      '<div title="onclick=getVariables(); YAML.parse()">Guide</div>',
      '<pre>&lt;svg/onload="getVariables(); YAML.parse()"&gt;</pre>',
      '<!-- <svg/onload="getVariables(); YAML.parse()"></svg> --><p>Guide</p>',
    ]) {
      expect(tavernIslandHasScript(html), isFalse, reason: html);
      expect(tavernIslandReadsStory(html), isFalse, reason: html);
      expect(tavernIslandOptionalLibraries(html), (zod: false, yaml: false), reason: html);
      expect(tavernIslandFormatsMessages(html), isFalse, reason: html);
    }
    expect(
      tavernIslandHasScript('<script type="application/json">{"guide":"/onload=getVariables()"}</script>'),
      isFalse,
    );
  });

  test('an empty adjacent event attribute still counts as a handler', () {
    for (final html in [
      '<svg/onload=""></svg>',
      '<button title="x"onclick="">Read</button>',
      '<button onclick=""></button>',
    ]) {
      expect(tavernIslandHasScript(html), isTrue, reason: html);
      expect(tavernIslandReadsStory(html), isFalse, reason: html);
      expect(tavernIslandOptionalLibraries(html), (zod: false, yaml: false), reason: html);
      expect(tavernIslandFormatsMessages(html), isFalse, reason: html);
    }
  });

  test('ordinary handlers and template code retain their existing selection', () {
    for (final html in [
      '<button onclick="getVariables(); YAML.parse(this.textContent)">Read</button>',
      '<template><button onclick="getVariables(); YAML.parse(this.textContent)">Read</button></template>',
      """<script>const template = '<button onclick="getVariables(); """
      """YAML.parse(this.textContent)">Read</button>';</script>""",
    ]) {
      expect(tavernIslandHasScript(html), isTrue, reason: html);
      expect(tavernIslandReadsStory(html), isTrue, reason: html);
      expect(tavernIslandOptionalLibraries(html), (zod: false, yaml: true), reason: html);
      expect(tavernIslandFormatsMessages(html), isFalse, reason: html);
    }
  });
}
