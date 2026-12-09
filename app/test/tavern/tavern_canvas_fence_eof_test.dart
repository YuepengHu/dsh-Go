import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('ordinary trailing fences finish at EOF on the canvas', () {
    const expected = '<p>before</p>\n<pre><code class="language-text">*x*</code></pre>';
    for (final mark in ['```', '~~~']) {
      final input = 'before\n\n${mark}text\n*x*';
      expect(tavernStoryHtml(input), expected);
      expect(tavernStoryHtml(input, streaming: true), expected);
    }
  });

  test('complete fences and ordinary prose keep their existing output', () {
    expect(tavernStoryHtml('one\n*two*'), '<p>one<br><em>two</em></p>');
    const input = '~~~text\nx\n~~~';
    const code = '<pre><code class="language-text">x</code></pre>';
    for (final streaming in [false, true]) {
      expect(tavernStoryHtml(input, streaming: streaming), code);
      expect(tavernStoryHtml('$input\nafter', streaming: streaming), '$code\n<p>after</p>');
    }
  });

  test('unfinished HTML fences retain the existing stored and streaming routes', () {
    const labelled = '~~~html\n<div>x</div>';
    expect(tavernStoryHtml(labelled), '<p>~~~html<br><div>x</div></p>');
    expect(tavernStoryHtml(labelled, streaming: true), isEmpty);

    const document = '~~~text\n<body>x</body>';
    expect(
      tavernStoryHtml(document),
      '<p>~~~text</p>\n<template data-dsh-front>&lt;body&gt;x&lt;/body&gt;</template>',
    );
    expect(tavernStoryHtml(document, streaming: true), isEmpty);
  });

  test('earlier HTML excludes the new EOF tail, including containers spanning a complete fence', () {
    const unfinished = '<section>\n~~~text\nx';
    expect(tavernStoryHtml(unfinished), unfinished);
    expect(
      tavernStoryHtml('<section>ready</section>\n\n~~~text\nx'),
      '<section>ready</section>\n<p>~~~text<br>x</p>',
    );
    // Keep the original output here; this change does not reinterpret HTML
    // which began before the last complete fence advanced the source cursor.
    expect(
      tavernStoryHtml('<section>\n~~~text\nold\n~~~\n~~~text\nx\n</section>'),
      '<section>\n<pre><code class="language-text">old</code></pre>\n<p>~~~text<br>x<br></section></p>',
    );
  });

  test('an earlier unfinished fence does not displace a later complete fence', () {
    // This keeps the current complete-fence priority, not a full CommonMark parser.
    expect(
      tavernStoryHtml('~~~text\nx\n```js\ny\n```'),
      '<p>~~~text<br>x</p>\n<pre><code class="language-js">y</code></pre>',
    );
  });
}
