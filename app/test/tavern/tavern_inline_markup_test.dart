import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:dsh_app/tavern/tavern_islands.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:html/parser.dart' show parseFragment;

void main() {
  for (final (name, render) in <(String, String Function(String))>[
    ('canvas', (text) => tavernStoryHtml(text)),
    ('island', (text) => (tavernParts(text).single as TavernIslandPart).html),
  ]) {
    test('$name keeps code spans separate from multiline button attributes', () {
      const source = 'Pick `*code*` <button\nclass="choice" title="`attr`\n*literal*">one</button>.\n*Next*';
      final p = parseFragment(render(source)).querySelector('p')!;
      expect(p.querySelector('code')!.text, '*code*');
      final button = p.querySelector('button.choice')!;
      expect(button.text, 'one');
      expect(button.attributes['title'], '`attr`\n*literal*');
      expect(button.querySelector('code'), isNull);
      expect(p.querySelectorAll('br'), hasLength(1));
      expect(p.querySelectorAll('em').map((e) => e.text), ['Next']);
    });

    test('$name keeps multiline button markup inside prose', () {
      const source = 'Choose <button\nclass="choice" title="3 > 2\n*literal*">Open</button>.\n*Continue*';
      final p = parseFragment(render(source)).querySelector('p')!;
      final button = p.querySelector('button.choice');
      expect(button, isNotNull);
      expect(button!.text, 'Open');
      expect(button.attributes['title'], '3 > 2\n*literal*');
      expect(p.querySelectorAll('br'), hasLength(1));
      expect(p.querySelector('em')!.text, 'Continue');
      expect(p.text, 'Choose Open.Continue');
    });
  }

  test('canvas keeps earlier button attributes when a blank line splits the title', () {
    const source = 'Pick <button class="choice" title="3 > 2\n\ncontinued">one</button>.';
    final button = parseFragment(tavernStoryHtml(source)).querySelector('button.choice');
    expect(button, isNotNull);
    expect(button!.text, 'one');
  });

  test('canvas keeps quoted prose breaks outside the tag', () {
    const source = '> Pick <button\n> class="choice">one</button>\n> *Next*';
    final p = parseFragment(tavernStoryHtml(source)).querySelector('blockquote p')!;
    expect(p.querySelector('button.choice')!.text, 'one');
    expect(p.querySelectorAll('br'), hasLength(1));
    expect(p.querySelector('em')!.text, 'Next');
  });
}
