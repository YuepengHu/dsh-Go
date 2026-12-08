import 'dart:convert';

import 'package:dsh_app/companion/social/diplomatic_runner.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:flutter_test/flutter_test.dart';

const _fish = SocialCard(fishId: 'g', fishName: '小芦', ownerAlias: '小满');
const _home = 'reportForGuestOwner';
const _postcard = 'reportForHostOwner';

Future<VisitOutcome> _visit(String field, String sentence) {
  var calls = 0;
  final runner = DiplomaticRunner(({required system, required input, required maxTokens, cancelled}) async {
    if (++calls == 1) {
      return jsonEncode({
        'guestGift': '茶',
        'hostGift': '贝壳',
        'rounds': [
          {'guest': '……', 'host': '那我把炉子添上。'},
        ],
      });
    }
    return jsonEncode({
      _home: ['我带去了茶。', '我带回了一只贝壳。', field == _home ? sentence : '茶还热着。'],
      _postcard: ['我坐在窗边。', field == _postcard ? sentence : '我听了一会叶响。'],
    });
  }, () => 'zh');
  return runner.run(guest: _fish, host: _fish, gift: VisitGift.tea);
}

Matcher _failure(SocialFailure failure) => throwsA(isA<SocialException>().having((e) => e.failure, 'failure', failure));

void main() {
  for (final field in [_home, _postcard]) {
    test('$field cannot count a sentence with only punctuation, space or invisible text', () async {
      for (final empty in ['\u200b。', '“！”', '「\u200d　」。', '\u3164.', '\u2800。', '……！', '‼。']) {
        await expectLater(_visit(field, empty), _failure(SocialFailure.noModel));
      }
    });

    test('$field accepts quoted words, numbers and emoji without changing the dialogue pause', () async {
      for (final sentence in [
        '「风来了！」',
        '“Oui!”',
        '“ريح!”',
        '３。',
        '👨‍👩‍👧‍👦。',
        '#️⃣。',
        '‼️。',
        '\u2801。',
        '\u280b。',
        '\u2801\u2800\u280b。',
      ]) {
        final result = await _visit(field, sentence);
        final report = field == _home ? result.reportForGuestOwner : result.reportForHostOwner;
        expect(report, endsWith(sentence));
        expect(result.transcript.first.text, '……');
      }
    });

    test('$field retains the privacy error for an address surrounded by quotation marks', () async {
      await expectLater(_visit(field, '“twig@example.org。”'), _failure(SocialFailure.privateText));
    });
  }
}
