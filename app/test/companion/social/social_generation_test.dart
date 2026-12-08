import 'package:dsh_app/companion/social/social_generation.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('redacts international contacts, credentials, URLs and file paths on both crossings', () {
    for (final raw in [
      '拾光@example.org',
      'reed@例子.test',
      '+86 138-0013-8000',
      'Bearer abcd12345678',
      '/storage/emulated/0/studio/diary.txt',
      r'C:\Users\Fern\diary.txt',
      '"/Users/Fern/Private Notes/march.md"',
      'https://example.org/garden',
    ]) {
      for (final clean in [socialInput, socialOutput]) {
        final text = clean('A leaf. $raw A cup.');
        expect(text, isNot(contains(raw)));
        expect(text, contains('A leaf.'));
        expect(text, contains('A cup.'));
      }
    }
    expect(socialInput('密钥：春日灯笼'), isNot(contains('春日灯笼')));
    expect(
      () => socialOutput('密钥：春日灯笼'),
      throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.privateText)),
    );
  });

  test('keeps a complete punctuation grapheme when clipping', () {
    expect(socialClip('ab.\u0301cdef', 4), 'ab.\u0301');
  });
}
