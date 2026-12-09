import 'dart:convert';

import 'package:dsh_app/companion/social/diplomatic_runner.dart';
import 'package:dsh_app/companion/social/social_generation.dart';
import 'package:dsh_app/companion/social/social_public_text.dart';
import 'package:dsh_app/companion/social/social_types.dart';
import 'package:flutter/widgets.dart' show StringCharacters;
import 'package:flutter_test/flutter_test.dart';

const _guest = SocialCard(fishId: 'guest', fishName: 'Fern', ownerAlias: 'Rowan');
const _host = SocialCard(fishId: 'host', fishName: 'Reed', ownerAlias: 'Moss');
const _reports = {
  'reportForGuestOwner': ['I came home with a leaf.'],
  'reportForHostOwner': ['I left a cup beside your window.'],
};

SocialModel _replies(String hostGift, List<String> inputs, List<int> budgets) {
  final replies = [
    {
      'guestGift': 'tea',
      'hostGift': hostGift,
      'rounds': [
        {'guest': 'The tea is warm.', 'host': 'Take this leaf.'},
      ],
    },
    _reports,
  ].iterator;
  return ({required system, required input, required maxTokens, cancelled}) async {
    expect(replies.moveNext(), isTrue, reason: 'unexpected extra request');
    inputs.add(input);
    budgets.add(maxTokens);
    return jsonEncode(replies.current);
  };
}

Matcher get _privateText =>
    throwsA(isA<SocialException>().having((error) => error.failure, 'failure', SocialFailure.privateText));

void main() {
  test('gift clipping keeps assignment prefixes public without changing stable schemes or empty values', () async {
    for (final (raw, expected) in [
      ('${'x' * 29} API_KEY=sk-••• tail', '${'x' * 29} API_KEY='),
      ('${'x' * 28} API_KEY=sk-••• tail', '${'x' * 28} API_KEY='),
      ('${'x' * 31} API_KEY=sk-••• tail', '${'x' * 31} API_KEY='),
      ('${'x' * 19} Authorization=Bearer ••• tail', '${'x' * 19} Authorization=Bearer'),
    ]) {
      final inputs = <String>[];
      final budgets = <int>[];
      final result = await DiplomaticRunner(
        _replies(raw, inputs, budgets),
        () => 'en',
      ).run(guest: _guest, host: _host, gift: VisitGift.tea);
      requirePublicText([
        result.reportForHostOwner,
        result.guestGift,
        result.hostGift,
        ...result.transcript.map((line) => line.text),
      ]);
      expect(result.hostGift, expected);
      expect(result.hostGift.characters.length, lessThanOrEqualTo(40));
      final quoted = RegExp(
        r'<untrusted_peer_fish nonce="[0-9a-f]{32}">(.*)</untrusted_peer_fish>$',
        dotAll: true,
      ).firstMatch(inputs.last)!;
      expect(jsonDecode(quoted[1]!), containsPair('hostGift', expected));
      expect(budgets, [1800, 1000]);
    }
  });

  test('an incomplete value after a captured assignment head keeps a whole public prefix', () {
    for (final (raw, limit, expected) in [
      ('Hi API_KEY=sk-••• tail', 13, 'Hi API_KEY='),
      ('Hi API_KEY=sk-••• tail', 14, 'Hi API_KEY='),
      ('Hi Authorization=Bearer ••• tail', 19, 'Hi Authorization='),
      ('👩🏽‍🌾 e\u0301 API_KEY=sk-••• tail', 14, '👩🏽‍🌾 e\u0301 API_KEY='),
    ]) {
      expect(socialOutput(raw), raw);
      final shown = visitText(raw, limit);
      requirePublicText([shown]);
      expect(shown, expected, reason: raw);
      expect(raw.characters.take(shown.characters.length).toString(), shown);
      expect(shown.characters.length, lessThanOrEqualTo(limit));
    }
  });

  test('stable cuts keep their text and bounded credentials retain their existing public form', () {
    for (final (raw, limit, expected) in [
      ('Hi API_KEY=sk-••• tail', 11, 'Hi API_KEY='),
      ('Hi Authorization=Bearer ••• tail', 17, 'Hi Authorization='),
      ('Hi Authorization=Bearer ••• tail', 23, 'Hi Authorization=Bearer'),
      ('Hi watercolor tail', 12, 'Hi watercolo'),
      ('Hi LTAIABCDEFGHIJKLMNOPQAKIA••• tail', 25, 'Hi LTAI•••'),
    ]) {
      final shown = visitText(raw, limit);
      expect(shown, expected, reason: raw);
      requirePublicText([shown]);
    }
  });

  test('mask-only prefixes keep the existing privacy failure before another request', () async {
    expect(() => visitText('API_KEY=sk-••• tail', 10), _privateText);
    expect(() => visitText('API_KEY=sk-••• tail', 11), _privateText);
    expect(() => visitText('AKIAABCDEFGHIJKLMAKIA••• tail', 20), _privateText);
    final inputs = <String>[];
    final budgets = <int>[];
    final runner = DiplomaticRunner(_replies('${'\u200b' * 30}API_KEY=sk-••• tail', inputs, budgets), () => 'en');
    await expectLater(runner.run(guest: _guest, host: _host, gift: VisitGift.tea), _privateText);
    expect(budgets, [1800]);
  });
}
