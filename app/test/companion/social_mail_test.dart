import 'dart:convert';
import 'dart:typed_data';

import 'package:dsh_app/companion/social/social_card_codec.dart';
import 'package:dsh_app/companion/social/social_identity.dart';
import 'package:dsh_app/companion/social/social_mail.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:dsh_app/remote/secret_store.dart';
import 'package:dsh_remote/dsh_remote.dart' show NoiseIkSession, NoiseRole;
import 'package:flutter_test/flutter_test.dart';

void main() {
  late SocialIdentity guest, host;
  late SignedSocialCard guestCard, hostCard;
  late Map<String, Object?> pair;

  Future<SignedSocialCard> card(SocialIdentity self, String name) => const SocialCardCodec().sign(
    SocialCard(fishId: self.fishId, fishName: name, ownerAlias: ''),
    self,
    updatedAtMs: 321,
  );

  setUpAll(() async {
    guest = await SocialIdentity.load(MemorySecretStore());
    host = await SocialIdentity.load(MemorySecretStore());
    guestCard = await card(guest, '小鱼');
    hostCard = await card(host, '小鲸');
    pair = {'token': encodeSocialBase64(List<int>.generate(16, (i) => i))};
  });

  Uint8List seal(String kind, Map<String, Object?> body) =>
      sealSocialMail(self: guest, from: guestCard, to: hostCard, kind: kind, at: 123, body: body);

  test('strangers can open a pair invitation addressed to them', () async {
    final frame = seal('pair', pair);
    final opened = await openSocialMail(host, frame);
    expect(opened.kind, 'pair');
    expect(opened.at, 123);
    expect(opened.body, pair);
    expect(opened.from.canonical, guestCard.canonical);
    expect(frame, isNot(seal('pair', pair)));
    await expectLater(openSocialMail(guest, frame), throwsFormatException);
    frame.last ^= 1;
    await expectLater(openSocialMail(host, frame), throwsFormatException);
  });

  test('an authenticated envelope must carry the card of its handshake sender', () async {
    final frame = guest.withExchangeKey((key) {
      final session = NoiseIkSession(
        role: NoiseRole.initiator,
        localPrivateKey: key.privateKeyBase64Url,
        localPublicKey: key.publicKeyBase64Url,
        remotePublicKey: host.publicKey,
        prologue: utf8.encode('dsh.fish.mail.v1\n${host.fishId}'),
      );
      try {
        return session.writeHandshake(
          utf8.encode(jsonEncode({'v': 1, 'kind': 'pair', 'at': 123, 'from': hostCard.json, 'body': pair})),
        );
      } finally {
        session.destroy();
      }
    });
    await expectLater(openSocialMail(host, frame), throwsFormatException);
  });

  test('the 8 KiB limit applies after UTF-8 and Noise overhead', () async {
    final body = <String, Object?>{
      'reportForHostOwner': '',
      'guestGift': '茶',
      'hostGift': '贝壳',
      'transcript': [],
      'at': 123,
      'id': 'a',
    };
    final room = maxSocialMailBytes - seal('postcard', body).length;
    body['reportForHostOwner'] = 'a' * room;
    final frame = seal('postcard', body);
    expect(frame.length, maxSocialMailBytes);
    expect((await openSocialMail(host, frame)).body, body);
    body['reportForHostOwner'] = '${body['reportForHostOwner']}鱼';
    expect(() => seal('postcard', body), throwsFormatException);
    await expectLater(openSocialMail(host, Uint8List(8193)), throwsFormatException);
  });

  test('mail only carries fields supported for its kind', () async {
    for (final kind in ['pair_ok', 'card']) {
      expect((await openSocialMail(host, seal(kind, {}))).kind, kind);
      expect(() => seal(kind, {'extra': 'private'}), throwsFormatException);
    }
    expect(() => seal('pair', {'token': 'abc'}), throwsFormatException);
    expect(() => seal('other', {}), throwsFormatException);
  });
}
