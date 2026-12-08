import 'dart:convert';

import 'package:dsh_app/companion/social/diplomatic_runner.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:flutter_test/flutter_test.dart';

const _fish = SocialCard(fishId: 'a', fishName: 'Pea', ownerAlias: 'Rue');
const _neighbor = SocialCard(fishId: 'b', fishName: 'Pip', ownerAlias: 'Ed');
const _designExample = 'My owner sent me to visit, and I completed the interaction as requested.';

Future<VisitOutcome> _visit(
  List<String> systems, {
  String guest = 'I was passing your window.',
  String host = 'That cup is still warm.',
  String home = 'I sat on the step.',
  String postcard = 'I still remember the blue cup.',
}) {
  final runner = DiplomaticRunner(({required system, required input, required maxTokens, cancelled}) async {
    systems.add(system);
    if (systems.length == 1) {
      return jsonEncode({
        'rounds': [
          {'guest': guest, 'host': host},
        ],
        'guestGift': '',
        'hostGift': 'blue chalk',
      });
    }
    return jsonEncode({
      'reportForGuestOwner': [home, 'I brought home the blue chalk.', 'It fits in the little drawer.'],
      'reportForHostOwner': [postcard, 'I put the cup back on the shelf.'],
    });
  }, () => 'en');
  return runner.run(guest: _fish, host: _neighbor, gift: VisitGift.none);
}

void main() {
  final rejected = throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.noModel));
  for (final (name, run, calls) in <(String, Future<VisitOutcome> Function(List<String>), int)>[
    ('guest repeats the design appendix example', (s) => _visit(s, guest: _designExample), 1),
    ('guest explains the visit as an errand', (s) => _visit(s, guest: 'My owner sent me to see you.'), 1),
    ('host calls the visit an assignment', (s) => _visit(s, host: 'My owner told me to come over.'), 1),
    ('home report uses the assignment voice', (s) => _visit(s, home: 'My owner asked me to call on you.'), 2),
    ('postcard repeats the design appendix example', (s) => _visit(s, postcard: _designExample), 2),
    ('postcard uses a passive assignment', (s) => _visit(s, postcard: 'I was sent by my owner to visit.'), 2),
  ]) {
    test(name, () async {
      final systems = <String>[];
      await expectLater(run(systems), rejected);
      expect(systems, hasLength(calls));
    });
  }

  for (final sentence in [
    'My owner sent me to Paris last spring.',
    'I was sent by my owner to the fish market last week.',
  ]) {
    test('an ordinary past destination is kept: $sentence', () async {
      final systems = <String>[];
      final visit = await _visit(systems, guest: sentence, postcard: sentence);
      expect(visit.transcript.first.text, sentence);
      expect(visit.reportForHostOwner, contains(sentence));
    });
  }

  test('ordinary conversation about an owner remains in both voices and notes', () async {
    final systems = <String>[];
    const guest = 'I asked my owner to mend the chipped cup.';
    const host = 'My owner sent me two cups last winter.';
    const home = 'My owner asked me about the little blue shelf.';
    const postcard = 'My owner told me the handle had always been crooked.';
    final visit = await _visit(systems, guest: guest, host: host, home: home, postcard: postcard);
    expect(visit.transcript.map((line) => line.text), [guest, host]);
    expect(visit.reportForGuestOwner, contains(home));
    expect(visit.reportForHostOwner, contains(postcard));
    expect(systems, hasLength(2));
  });
}
