import 'package:dsh_app/companion/social/social_generation.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('public sketches keep unbroken text before a masked contact and mixed-case web address', () {
    final prose = '叶' * 1100;
    for (final clean in [socialInput, socialOutput]) {
      expect(clean(prose), prose);
      expect(clean('a@b.test+tea@c.test'), '••••••');
      expect(clean('$prose 盆边.cha+信@小院.example。'), '$prose •••。');
      expect(clean('$prose WWW.FERN.EXAMPLE/path。'), '$prose •••。');
      expect(clean('$prose DshGo://post/1。'), '$prose •••。');
    }
  });

  for (final (label, text, cleaned) in [
    ('fullwidth email dot', '给 alice@example．org。明天再聊', '给 •••。明天再聊'),
    ('halfwidth email dot', '给 alice@example｡org。明天再聊', '给 •••。明天再聊'),
    ('ASCII email before a sentence', '给 alice@example.org。明天再聊', '给 •••。明天再聊'),
    ('public account mention', '鱼友@小明。明天喝茶', '鱼友@小明。明天喝茶'),
  ]) {
    test('public contact text preserves the boundary of $label', () {
      for (final clean in [socialInput, socialOutput]) {
        expect(clean(text), cleaned);
      }
    });
  }
}
