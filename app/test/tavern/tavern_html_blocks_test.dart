import 'package:dsh_app/tavern/tavern_canvas.dart' show tavernStoryHtml;
import 'package:dsh_app/tavern/tavern_islands.dart' show TavernIslandPart, tavernHtmlBlocks, tavernParts;
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('tag examples in attributes leave the following prose in its own paragraphs', () {
    for (final panel in [
      '<div title="Example <textarea> here">panel</div>',
      '<div><story-状态 title="Example <textarea>">panel</story-状态></div>',
      '<div><story-状态\n\n hidden title="Example <textarea>">panel</story-状态></div>',
      "<div title='Example > <pre> here'>panel</div>",
      '<div title="Example\n\n<textarea> here">panel</div>',
    ]) {
      final message = '$panel\n\n## Next\n\nThe *end*.';
      expect(tavernHtmlBlocks(message), [panel, '## Next', 'The *end*.']);
      expect(tavernStoryHtml(message), '$panel\n<h2>Next</h2>\n<p>The <em>end</em>.</p>');
      expect((tavernParts(message).single as TavernIslandPart).html, '$panel\n<p>## Next</p>\n<p>The <em>end</em>.</p>');
    }
  });

  test('a less-than comparison cannot consume the next paragraphs as attributes', () {
    for (final first in ['Compare a<b.', 'Compare a<b']) {
      const heading = '## Next';
      const last = 'Return a > b.';
      final text = [first, heading, last].join('\n\n');
      expect(tavernHtmlBlocks(text), [first, heading, last]);
      expect(tavernStoryHtml(text), contains('<h2>Next</h2>'));
    }
  });

  test('ordinary words between two comparisons stay in separate paragraphs', () {
    const parts = ['Compare the two limits: a<b', 'The left value is smaller.', 'When a > b, reverse the result.'];
    final text = parts.join('\n\n');
    expect(tavernHtmlBlocks(text), parts);
    expect(tavernStoryHtml(text), contains('<p>The left value is smaller.</p>'));
  });

  test('a multiline panel keeps its binding attribute and surrounding prose', () {
    const panel = '<div\n\n [hidden]="closed" title="Example <textarea>">panel</div>';
    final text = '$panel\n\n## Next';
    expect(tavernHtmlBlocks(text), [panel, '## Next']);
    expect(tavernStoryHtml(text), '$panel\n<h2>Next</h2>');
  });

  test('inline disclosure keeps boolean attributes after the break and its summary', () {
    for (final attributes in ['open', 'open itemscope', 'itemscope open']) {
      final panel = '<div>Status: <details\n\n $attributes title="Example <textarea>">'
          '<summary>Read</summary></details></div>';
      final text = '$panel\n\n## Next';
      expect(tavernHtmlBlocks(text), [panel, '## Next']);
      expect(tavernStoryHtml(text), '$panel\n<h2>Next</h2>');
    }
  });

  test('multiline attributes stay with an inline control closed after its children', () {
    for (final tail in ['open', 'open data-end="last"']) {
      final panel = '<div>Status: <details\n\n title="Example <textarea>"\n\n $tail>'
          '<summary><b>Read</b></summary></details></div>';
      final text = '$panel\n\n## Next';
      expect(tavernHtmlBlocks(text), [panel, '## Next']);
      expect(tavernStoryHtml(text), '$panel\n<h2>Next</h2>');
    }
  });

  test('closing tag examples in attributes, comments and textarea do not join comparisons', () {
    for (final sample in ['<span title="</b>">end</span>', '<!-- </b> -->', '<textarea>Example </b></textarea>']) {
      final parts = ['Compare a<b', 'Some words.', 'Return a > $sample'];
      expect(tavernHtmlBlocks(parts.join('\n\n')), parts);
    }
  });

  test('text-only HTML elements cannot supply a closing tag for an earlier comparison', () {
    for (final tag in ['title', 'iframe', 'xmp', 'noembed', 'noframes', 'noscript', 'plaintext']) {
      final sample = '<$tag>Example </b></$tag>';
      final parts = ['Compare a<b', 'Some words.', 'Return a > $sample'];
      expect(tavernHtmlBlocks(parts.join('\n\n')), parts);
    }
    const tail = ['Compare a<b', 'Some words.', 'Return a > <plaintext>text</plaintext></b>'];
    expect(tavernHtmlBlocks(tail.join('\n\n')), tail);
    const pre = '<div>Sample: <pre\n\n title="Example <textarea>"\n\n data-note>'
        '<span title="not </pre>">text</span></pre></div>';
    expect(tavernHtmlBlocks('$pre\n\n## Next'), [pre, '## Next']);
  });

  test('preformatted children and textarea text keep their own closing rules', () {
    for (final panel in [
      '<pre><span title="</pre>">a</span>\n  \nb</pre>',
      '<textarea>Example <span title="\n\ntext</textarea>',
      '<pre><!-- </pre> -->\n  \nb</pre>',
    ]) {
      expect(tavernHtmlBlocks('$panel\n\nTail'), [panel, 'Tail']);
    }
  });
}
