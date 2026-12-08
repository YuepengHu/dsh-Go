import 'dart:convert';

import 'package:dsh_app/companion/social/diplomatic_runner.dart';
import 'package:dsh_app/companion/social/social_card_drafter.dart';
import 'package:dsh_app/companion/social/social_generation.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a shortened web address stays off the wire and off a published draft', () async {
    final inputs = <String>[];
    final drafter = ModelSocialCardDrafter(({required system, required input, required maxTokens, cancelled}) async {
      inputs.add(input);
      return jsonEncode({
        'publicPersona': '把叶子画在 小院.测试/手账。雨后再添一笔。',
        'greetingLine': '进来喝杯茶。',
        'tags': ['茶'],
      });
    }, () => 'zh');
    final card = await drafter.draft(
      base: const SocialCard(fishId: 'g', fishName: '芦', ownerAlias: '慢慢'),
      persona: 'Leaves notes at garden.example.org/fern. Brings tea.',
      variant: 0,
    );
    final request = jsonDecode(inputs.single) as Map;
    expect(request['persona'], 'Leaves notes at •••. Brings tea.');
    expect(card.publicPersona, '把叶子画在 •••。雨后再添一笔。');
  });

  test('a postcard keeps its English sentence ending after masking an address or local path', () async {
    const base = SocialCard(fishId: 'g', fishName: 'Ash', ownerAlias: 'June');
    for (final address in [
      'https://example.org/garden',
      'www.example.org/garden',
      '~/Garden/leaf.txt',
      '/Users/Fern/Garden/leaf.txt',
      r'C:\Users\Fern\Garden\leaf.txt',
    ]) {
      final replies = [
        {
          'guestGift': 'tea',
          'hostGift': 'spoon',
          'rounds': [
            {'guest': 'I brought tea.', 'host': 'Take a spoon.'},
          ],
        },
        {
          'reportForGuestOwner': ['I took tea.', 'I brought back a spoon.', 'I left a note at $address.'],
          'reportForHostOwner': ['I heard the leaves.', 'I went home at dusk.'],
        },
      ].iterator;
      final runner = DiplomaticRunner(({required system, required input, required maxTokens, cancelled}) async {
        expect(replies.moveNext(), isTrue);
        return jsonEncode(replies.current);
      }, () => 'en');
      final visit = await runner.run(guest: base, host: base, gift: VisitGift.tea);
      expect(visit.reportForGuestOwner, 'I took tea. I brought back a spoon. I left a note at •••.');
    }
  });

  test('standalone filenames, initials and surrounding punctuation stay readable', () {
    for (final clean in [socialInput, socialOutput]) {
      expect(clean('Read notes.md with R.J. after tea.'), 'Read notes.md with R.J. after tea.');
      expect(clean('Leaf (garden.example.org/fern), then sun.'), 'Leaf (•••), then sun.');
      expect(clean('Visit garden.example.org:8443/fern later.'), 'Visit ••• later.');
      expect(clean('garden.example.org'), 'garden.example.org');
      expect(clean('路径 garden.example.org/fern?leaf=green，明天回来。'), '路径 •••，明天回来。');
    }
  });
}
