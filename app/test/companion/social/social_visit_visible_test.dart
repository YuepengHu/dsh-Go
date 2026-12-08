import 'dart:convert';

import 'package:dsh_app/companion/social/diplomatic_runner.dart';
import 'package:dsh_app/companion/social/social_generation.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:flutter_test/flutter_test.dart';

const _base = SocialCard(fishId: 'ae01', fishName: '小芦', ownerAlias: '');
const _masked = 'twig@example.org。';
const _mail = {
  'reportForGuestOwner': ['我带去了麦茶。', '我带回一张书签。', '茶壶还暖着。'],
  'reportForHostOwner': ['我把茶壶放在檐下了。', '凉一点再喝。'],
};
Map<String, Object?> _scene({String guest = '麦茶还热着。', String gift = '书签'}) => {
  'guestGift': '麦茶',
  'hostGift': gift,
  'rounds': [
    {'guest': guest, 'host': '这张书签留给你。'},
  ],
};

SocialModel _script(List<Object> replies) {
  final sequence = replies.iterator;
  return ({required system, required input, required maxTokens, cancelled}) async {
    expect(sequence.moveNext(), isTrue, reason: 'unexpected extra request');
    return jsonEncode(sequence.current);
  };
}

Matcher get _privateText =>
    throwsA(isA<SocialException>().having((error) => error.failure, 'failure', SocialFailure.privateText));

void main() {
  for (final scene in [_scene(guest: _masked), _scene(gift: _masked)]) {
    test('rejects a masked-only ${scene['hostGift'] == _masked ? 'gift' : 'utterance'} before the postcard', () async {
      final runner = DiplomaticRunner(_script([scene]), () => 'zh_CN');
      await expectLater(runner.run(guest: _base, host: _base, gift: VisitGift.tea), _privateText);
    });
  }

  test('a masked-only sentence cannot fill a required slot on the postcard', () async {
    final runner = DiplomaticRunner(
      _script([
        _scene(),
        {
          ..._mail,
          'reportForHostOwner': [_masked, '凉一点再喝。'],
        },
      ]),
      () => 'zh_CN',
    );
    await expectLater(runner.run(guest: _base, host: _base, gift: VisitGift.tea), _privateText);
  });
}
