// 伙伴小屋的邻里（docs/design/companion-social.md）: what the room's pages
// show and ask for. The pages read [companionSocialProvider] and call its
// controller; how cards are signed, carried and stored stays behind it.
//
// Nothing here is private to the person: a [SocialCard] is what friends see,
// a [VisitPostcard] is what both homes keep.

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'social_types.dart';

export 'social_types.dart';

final socialCardDrafterProvider = Provider<SocialCardDrafter>((ref) => throw UnimplementedError());
final visitRunnerProvider = Provider<VisitRunner>((ref) => throw UnimplementedError());

/// Overridden by the real controller once it is wired; until then the room
/// shows no social entry at all.
final companionSocialProvider = NotifierProvider<CompanionSocialController, CompanionSocialState>(
  _UnavailableSocialController.new,
);

/// Null while hidden, offline or not sharing: the room then shows no count.
/// Watching it is what keeps the heartbeat going, so only the open room does.
final oceanPulseProvider = StreamProvider.autoDispose<OceanPulse?>((ref) => Stream.value(null));

class _UnavailableSocialController extends CompanionSocialController {
  @override
  CompanionSocialState build() => const CompanionSocialState();

  Never _no() => throw const SocialException(SocialFailure.offline);

  @override
  Future<void> draftCard() async => _no();
  @override
  Future<void> publishCard(SocialCard card) async => _no();
  @override
  Future<SocialInvite> createInvite() async => _no();
  @override
  Future<SocialNeighbor> acceptInvite(String text) async => _no();
  @override
  Future<void> sendVisit(String fishId, {required VisitGift gift, String? note}) async => _no();
  @override
  void acknowledgeHomecoming() {}
  @override
  Future<void> markRead(String postcardId) async {}
  @override
  Future<void> keepPostcard(String postcardId) async {}
  @override
  Future<void> setPace(SocialPace pace) async {}
  @override
  Future<void> setSharePulse(bool on) async {}
  @override
  Future<void> setHidden(bool on) async {}
  @override
  Future<void> removeNeighbor(String fishId, {bool block = false}) async {}
}
