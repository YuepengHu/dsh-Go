import 'dart:convert';

import 'package:dsh_app/companion/social/diplomatic_runner.dart';
import 'package:dsh_app/companion/social/social_card_drafter.dart';
import 'package:dsh_app/companion/social/social_generation.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:flutter_test/flutter_test.dart';

const _base = SocialCard(fishId: 'g', fishName: '小芦', ownerAlias: '');
const _card = {
  'publicPersona': '收集茶籽。',
  'tags': ['茶'],
  'greetingLine': '进来喝杯茶。',
  'ownerAlias': '秋',
};
const _report = {
  'reportForGuestOwner': ['我带去了茶。', '我带回了贝壳。', '茶已经放凉了。'],
  'reportForHostOwner': ['我坐在窗边。', '我听了一会叶响。'],
};

Map<String, Object> _scene(String guest) => {
  'guestGift': '茶',
  'hostGift': '贝壳',
  'rounds': [
    {'guest': guest, 'host': '茶还热着。'},
  ],
};

SocialModel _reply(Object Function() next) =>
    ({required system, required input, required maxTokens, cancelled}) async => jsonEncode(next());

Matcher get _noModel => throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.noModel));

void main() {
  for (final field in _card.keys) {
    test('a draft retries a format-only $field and keeps the readable reply', () async {
      var calls = 0;
      final model = _reply(() {
        if (++calls == 1) {
          return {
            ..._card,
            field: field == 'tags' ? ['\u200b'] : '\u200d',
          };
        }
        return _card;
      });
      final result = await ModelSocialCardDrafter(model, () => 'zh').draft(base: _base, persona: '', variant: 0);
      expect(calls, 2);
      expect(result.publicPersona, _card['publicPersona']);
      expect(result.greetingLine, _card['greetingLine']);
      expect(result.ownerAlias, _card['ownerAlias']);
      expect(result.tags, _card['tags']);
    });
  }

  test('the zero-dot braille pattern cannot fill a public persona', () async {
    var calls = 0;
    final model = _reply(() => ++calls == 1 ? {..._card, 'publicPersona': '\u2800'} : _card);
    final result = await ModelSocialCardDrafter(model, () => 'zh').draft(base: _base, persona: '', variant: 0);
    expect(calls, 2);
    expect(result.publicPersona, _card['publicPersona']);
  });

  for (final blank in ['\u034f', '\u2800']) {
    test('a masked address followed by code point ${blank.runes.single} stays a privacy failure', () async {
      var calls = 0;
      final model = _reply(() {
        calls++;
        return {..._card, 'publicPersona': 'leaf@example.org $blank'};
      });
      await expectLater(
        ModelSocialCardDrafter(model, () => 'zh').draft(base: _base, persona: '', variant: 0),
        throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.privateText)),
      );
      expect(calls, 1);
    });
  }

  test('two format-only replies exhaust the usual draft retry', () async {
    var calls = 0;
    final model = _reply(() {
      calls++;
      return {..._card, 'greetingLine': '\u200b \u200d'};
    });
    await expectLater(ModelSocialCardDrafter(model, () => 'zh').draft(base: _base, persona: '', variant: 0), _noModel);
    expect(calls, 2);
  });

  test('invisible writing before the length boundary cannot borrow ink from beyond it', () async {
    var calls = 0;
    final model = _reply(() => ++calls == 1 ? {..._card, 'greetingLine': '${'\u200b' * 30}茶'} : _card);
    final result = await ModelSocialCardDrafter(model, () => 'zh').draft(base: _base, persona: '', variant: 0);
    expect(result.greetingLine, _card['greetingLine']);
    expect(calls, 2);
  });

  for (final value in ['\u200b', '\u200d', '\ufe0f', '\u2800']) {
    test('a turn made only of code point ${value.runes.single} stops before the closing call', () async {
      var calls = 0;
      final model = _reply(() => ++calls == 1 ? _scene(value) : _report);
      await expectLater(
        DiplomaticRunner(model, () => 'zh').run(guest: _base, host: _base, gift: VisitGift.tea),
        _noModel,
      );
      expect(calls, 1);
    });
  }

  test('visible emoji, decomposed accents, pauses and mixed format characters keep their original spelling', () async {
    for (final value in ['👨‍👩‍👧‍👦', 'e\u0301', '……', '\u200b叶\u200d', '\u2801', '\u280b', '\u2801\u2800\u280b']) {
      final model = _reply(() => {..._card, 'publicPersona': value});
      final draft = await ModelSocialCardDrafter(model, () => 'zh').draft(base: _base, persona: '', variant: 0);
      expect(draft.publicPersona, value);

      var calls = 0;
      final visit = await DiplomaticRunner(
        _reply(() => ++calls == 1 ? _scene(value) : _report),
        () => 'zh',
      ).run(guest: _base, host: _base, gift: VisitGift.tea);
      expect(visit.transcript.first.text, value);
      expect(calls, 2);
    }
  });
}
