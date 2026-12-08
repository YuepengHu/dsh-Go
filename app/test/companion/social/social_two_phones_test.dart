import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dsh_app/companion/companion_float.dart' show companionPackNameProvider;
import 'package:dsh_app/companion/social/companion_social_controller.dart';
import 'package:dsh_app/companion/social/social_client.dart';
import 'package:dsh_app/companion/social/social_identity.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:dsh_app/companion/social/social_store.dart';
import 'package:dsh_app/remote/secret_store.dart';
import 'package:dsh_app/state/workshop_account_state.dart';
import 'package:flutter/widgets.dart' show AppLifecycleState;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The HTTP boundary stores public cards and opaque mail. It has no phone keys.
class _Worker {
  final cards = <String, List<int>>{};
  final mail = <String, List<Map<String, Object?>>>{};
  int nextId = 0;
  DateTime now = DateTime(2026, 12, 9, 12);
  String? preserveNextAckFor;
  String? duplicateNextPostFor;
  String? loseNextPostResponseFor;
  final pulseMethods = <String>[];
  bool offlinePulse = false;

  Future<http.Response> handle(http.Request req) async {
    http.Response json(Object? value, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(value)), code);
    final path = req.url.pathSegments;
    final method = req.method;
    if (req.url.path == '/api/ocean/v1/pulse') {
      expect(req.headers['X-Fish-Key'], isNull);
      expect(req.headers['X-Fish-Sig'], isNull);
      expect(req.headers['Authorization'], isNull);
      expect(req.bodyBytes, isEmpty);
      pulseMethods.add(method);
      if (offlinePulse) throw http.ClientException('No connection');
      return json({'online': 2, 'today': 2, 'at': now.millisecondsSinceEpoch});
    }
    if (path.length < 5 || path.take(3).join('/') != 'api/fish/v1') throw StateError('Unexpected route ${req.url.path}');
    final fish = path[3];
    final route = path.skip(4).join('/');
    final inbox = mail.putIfAbsent(fish, () => []);
    if (!(route == 'card' && method == 'GET') && !(route == 'mail' && method == 'POST')) {
      final key = req.headers['X-Fish-Key']!;
      final signature = req.headers['X-Fish-Sig']!;
      final time = req.headers['X-Fish-Time']!;
      expect(fishIdForKey(decodeSocialBase64(key, 32)), fish);
      final signed = utf8.encode('dsh.fish.req.v1\n$method\n${req.url.path}\n$time\n${sha256.convert(req.bodyBytes)}');
      expect(await SocialIdentity.verify(signed, signature: signature, signingKey: key), isTrue);
    }
    switch ((method, route)) {
      case ('PUT', 'card'):
        cards[fish] = req.bodyBytes.toList();
        return json({});
      case ('GET', 'card'):
        final card = cards[fish];
        return card == null ? json({'error': 'not_found'}, 404) : http.Response.bytes(card, 200);
      case ('DELETE', 'card'):
        cards.remove(fish);
        return json({});
      case ('POST', 'mail'):
        void deliver() => inbox.add({
          'id': 'm${nextId++}', 'at': now.millisecondsSinceEpoch, 'body': encodeSocialBase64(req.bodyBytes),
        });
        deliver();
        if (duplicateNextPostFor == fish) {
          duplicateNextPostFor = null;
          deliver();
        }
        if (loseNextPostResponseFor == fish) {
          loseNextPostResponseFor = null;
          throw http.ClientException('Delivery response lost');
        }
        return json({}, 202);
      case ('GET', 'mail'):
        return json({'frames': inbox});
      case ('POST', 'mail/ack'):
        if (preserveNextAckFor == fish) {
          preserveNextAckFor = null;
        } else {
          final ids = (jsonDecode(req.body) as Map)['ids'] as List;
          inbox.removeWhere((entry) => ids.contains(entry['id']));
        }
        return json({});
      default:
        throw StateError('Unexpected route $method $route');
    }
  }
}

class _Drafter implements SocialCardDrafter {
  _Drafter(this.name);
  final String name;
  final variants = <int>[];

  @override
  Future<SocialCard> draft({required SocialCard base, required String persona, required int variant}) async {
    variants.add(variant);
    return base.copyWith(fishName: name, ownerAlias: '屋主', publicPersona: '在海边听雨');
  }
}

class _Runner implements VisitRunner {
  @override
  Future<VisitOutcome> run({required SocialCard guest, required SocialCard host, required VisitGift gift, String? note}) async {
    return const VisitOutcome(
      reportForGuestOwner: '我回来啦。', reportForHostOwner: '客人带来了茶。', guestGift: '茶', hostGift: '贝壳',
      transcript: [VisitLine(VisitSpeaker.guest, '你好'), VisitLine(VisitSpeaker.host, '欢迎')],
    );
  }
}

class _Phone {
  _Phone(this.worker, String name)
      : identity = MemorySecretStore(),
        directory = Directory.systemTemp.createTempSync('dsh-social-phone-'),
        drafter = _Drafter(name) {
    _start();
  }

  final _Worker worker;
  final Directory directory;
  final MemorySecretStore identity;
  final _Drafter drafter;
  late ProviderContainer container;
  Completer<Duration> waitStarted = Completer();
  Completer<void> finishWait = Completer();

  void _start() {
    final httpClient = MockClient(worker.handle);
    container = ProviderContainer(overrides: [
      socialStoreProvider.overrideWith((ref) async {
        final db = SocialStore.open(directory.path);
        ref.onDispose(db.close);
        return db;
      }),
      companionPackNameProvider.overrideWith((ref) async => null),
      socialIdentityStoreProvider.overrideWithValue(identity),
      workshopAccountStoreProvider.overrideWithValue(MemorySecretStore()),
      socialClientProvider.overrideWith((ref) {
        ref.onDispose(httpClient.close);
        return SocialClient(origin: Uri.parse('https://worker.invalid'), httpClient: httpClient, now: () => worker.now);
      }),
      socialNowProvider.overrideWithValue(() => worker.now),
      socialWaitProvider.overrideWithValue((duration) {
        waitStarted.complete(duration);
        return finishWait.future;
      }),
      visitRunnerProvider.overrideWithValue(_Runner()),
      socialCardDrafterProvider.overrideWithValue(drafter),
    ]);
  }

  CompanionSocialController get actions => container.read(companionSocialProvider.notifier);
  CompanionSocialState get state => container.read(companionSocialProvider);
  String get id => state.card!.fishId;

  Future<void> publish() async {
    await actions.sync();
    await actions.draftCard();
    await actions.publishCard(state.draft!);
  }

  Future<void> until(bool Function(CompanionSocialState state) predicate) {
    final complete = Completer<void>();
    final listener = container.listen(companionSocialProvider, (_, next) {
      if (predicate(next) && !complete.isCompleted) complete.complete();
    }, fireImmediately: true);
    return complete.future.timeout(const Duration(seconds: 10)).whenComplete(listener.close);
  }

  void restart() {
    container.dispose();
    waitStarted = Completer();
    finishWait = Completer();
    _start();
  }

  void dispose() {
    container.dispose();
    directory.deleteSync(recursive: true);
  }
}

Matcher _failsWith(SocialFailure reason) =>
    throwsA(isA<SocialException>().having((e) => e.failure, 'failure', reason));

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  late _Worker worker;
  late _Phone guest, host;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    worker = _Worker();
    guest = _Phone(worker, '小鱼');
    host = _Phone(worker, '小鲸');
    addTearDown(() { guest.dispose(); host.dispose(); });
    await guest.publish();
    await host.publish();
  });

  Future<SocialInvite> pair() async {
    final invite = await host.actions.createInvite();
    expect(invite.expiresAt.difference(worker.now), const Duration(minutes: 30));
    await guest.actions.acceptInvite(invite.link.toString());
    expect(guest.state.neighbors.single.card.fishId, host.id);
    await host.actions.sync();
    await guest.actions.sync();
    expect(host.state.neighbors.single.card.fishId, guest.id);
    return invite;
  }

  test('pair, visit, retry delivery and reopen the journal on two independent phones', () async {
    worker.duplicateNextPostFor = host.id;
    final invite = await pair();
    expect(host.state.neighbors, hasLength(1));
    await expectLater(host.actions.acceptInvite(invite.link.toString()), _failsWith(SocialFailure.ownInvite));
    final fresh = await host.actions.createInvite();
    await expectLater(guest.actions.acceptInvite(fresh.link.toString()), _failsWith(SocialFailure.alreadyNeighbors));

    await guest.actions.setHidden(true);
    expect(worker.cards.containsKey(guest.id), isFalse);
    await expectLater(host.actions.sendVisit(guest.id, gift: VisitGift.none), _failsWith(SocialFailure.neighborGone));

    worker.duplicateNextPostFor = host.id;
    final departure = Stopwatch()..start();
    await guest.actions.sendVisit(host.id, gift: VisitGift.tea);
    expect(guest.state.outing?.neighbor.card.fishId, host.id);
    await expectLater(guest.actions.sendVisit(host.id, gift: VisitGift.none), _failsWith(SocialFailure.outingUnderway));
    final delay = await guest.waitStarted.future;
    expect(delay, greaterThan(Duration.zero));
    expect(delay, lessThanOrEqualTo(const Duration(minutes: 1)));
    expect(departure.elapsed + delay, greaterThanOrEqualTo(const Duration(minutes: 1)));
    worker.now = worker.now.add(delay);
    guest.finishWait.complete();
    await guest.until((s) => s.homecoming != null);
    expect(guest.state.postcards.single.report, '我回来啦。');
    expect(guest.state.neighbors.single.visitsToday, 1);
    await expectLater(guest.actions.sendVisit(host.id, gift: VisitGift.none), _failsWith(SocialFailure.dailyCapReached));
    // The first ACK is lost. Both identical bytes under different delivery IDs
    // and the next poll after a restart must still yield exactly one postcard.
    await guest.actions.sync();
    worker.preserveNextAckFor = host.id;
    await host.actions.sync();
    expect(host.state.unread, 1);
    expect(host.state.postcards.single.kind, PostcardKind.received);
    expect(host.state.postcards.single.report, '客人带来了茶。');
    expect(host.state.postcards.single.transcript.map((line) => line.text), ['你好', '欢迎']);
    final id = host.state.postcards.single.id;
    await host.actions.keepPostcard(id);
    await host.actions.markRead(id);
    host.restart();
    await host.actions.sync();
    expect(host.state.postcards.single.id, id);
    expect(host.state.postcards.single.kept, isTrue);
    expect(host.state.unread, 0);
    expect(worker.mail[host.id], isEmpty);
    guest.actions.acknowledgeHomecoming();
    expect(guest.state.homecoming, isNull);
    await guest.actions.setHidden(false);
    expect(worker.cards.containsKey(guest.id), isTrue);
  });

  test('the issuer spends no token delivered at the thirty-minute expiry boundary', () async {
    final invite = await host.actions.createInvite();
    await guest.actions.acceptInvite(invite.link.toString());
    worker.now = invite.expiresAt;
    await host.actions.sync();
    expect(host.state.neighbors, isEmpty);
    expect(worker.mail[host.id], isEmpty);
    expect(worker.mail[guest.id], isEmpty);
  });

  test('an accepted pair POST with a lost response recovers after a restart', () async {
    final invite = await host.actions.createInvite();
    worker.loseNextPostResponseFor = host.id;
    await expectLater(guest.actions.acceptInvite(invite.link.toString()), _failsWith(SocialFailure.offline));
    expect(guest.state.neighbors, isEmpty);
    guest.restart();
    await guest.actions.sync();
    await host.actions.sync();
    await guest.actions.sync();
    expect(guest.state.neighbors.single.card.fishId, host.id);
    expect(host.state.neighbors.single.card.fishId, guest.id);
    await guest.actions.removeNeighbor(host.id);
    await expectLater(guest.actions.acceptInvite(invite.link.toString()), _failsWith(SocialFailure.inviteUsed));
  });

  test('draft variants, privacy refusal and saved preferences cross the controller boundary', () async {
    final original = worker.cards[guest.id]!.toList();
    final initialVariant = guest.drafter.variants.single;
    await guest.actions.draftCard();
    expect(guest.drafter.variants.last, initialVariant + 1);
    final draft = guest.state.draft!;
    await expectLater(guest.actions.publishCard(draft.copyWith(publicPersona: '我的邮箱 river@example.org')),
        _failsWith(SocialFailure.privateText));
    expect(worker.cards[guest.id], original);
    await expectLater(guest.actions.acceptInvite('no invitation'), _failsWith(SocialFailure.inviteInvalid));
    await guest.actions.setPace(const SocialPace(pace: VisitPace.custom, customDays: 4, perNeighborDailyCap: null));
    await guest.actions.setSharePulse(false);
    guest.restart();
    await guest.actions.sync();
    expect(guest.state.sharePulse, isFalse);
    expect(guest.state.pace.pace, VisitPace.custom);
    expect(guest.state.pace.customDays, 4);
    expect(guest.state.pace.perNeighborDailyCap, isNull);
  });

  test('blocking survives restart and ignores a genuine pair frame with a fresh token', () async {
    await pair();
    await host.actions.removeNeighbor(guest.id, block: true);
    await guest.actions.removeNeighbor(host.id);
    host.restart();
    await host.actions.sync();
    final fresh = await host.actions.createInvite();
    await guest.actions.acceptInvite(fresh.link.toString());
    await host.actions.sync();
    expect(host.state.neighbors, isEmpty);
    expect(worker.mail[host.id], isEmpty);
  });

  test('heartbeat is anonymous, consults persisted cadence and stops while sharing is disabled', () async {
    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    Future<OceanPulse?> openRoom() async {
      final sub = guest.container.listen(oceanPulseProvider, (_, _) {});
      try {
        return await guest.container.read(oceanPulseProvider.future).timeout(const Duration(seconds: 10));
      } finally {
        sub.close();
        await guest.container.pump();
      }
    }

    // A failed POST may have arrived, so reopening must not send another.
    worker.offlinePulse = true;
    expect(await openRoom(), isNull);
    worker.offlinePulse = false;
    guest.restart();
    await guest.actions.sync();
    worker.now = worker.now.add(const Duration(seconds: 179));
    expect((await openRoom())?.online, 2);
    worker.now = worker.now.add(const Duration(seconds: 1));
    expect((await openRoom())?.today, 2);
    expect(worker.pulseMethods, ['POST', 'GET', 'POST']);

    worker.now = worker.now.add(const Duration(minutes: 5));
    await guest.actions.setSharePulse(false);
    expect(await openRoom(), isNull);
    await guest.actions.setHidden(true);
    await guest.actions.setSharePulse(true);
    expect(await openRoom(), isNull);
    expect(worker.pulseMethods, hasLength(3));
    await guest.actions.setHidden(false);
    expect((await openRoom())?.online, 2);
    expect(worker.pulseMethods, ['POST', 'GET', 'POST', 'POST']);
  });

  test('leaving foreground clears a watched pulse; closing the room cancels its next refresh', () async {
    binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    final cleared = Completer<void>();
    final sub = guest.container.listen(oceanPulseProvider, (_, next) {
      if (next.hasValue && next.value == null && !cleared.isCompleted) cleared.complete();
    });
    try {
      expect((await guest.container.read(oceanPulseProvider.future))?.online, 2);
      binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await cleared.future.timeout(const Duration(seconds: 10));
      expect(worker.pulseMethods, ['POST']);
    } finally {
      sub.close();
      await guest.container.pump();
      worker.now = worker.now.add(const Duration(minutes: 5));
      binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    }
    await guest.actions.sync();
    expect(worker.pulseMethods, ['POST']);
  });

  test('an empty inbox does not rebuild the room on repeated polls', () async {
    final before = guest.state;
    var updates = 0;
    final subscription = guest.container.listen(companionSocialProvider, (_, _) => updates++);
    addTearDown(subscription.close);
    for (var i = 0; i < 10; i++) {
      await guest.actions.sync();
    }
    expect(updates, 0);
    expect(identical(guest.state.neighbors, before.neighbors), isTrue);
    expect(identical(guest.state.postcards, before.postcards), isTrue);
  });

  test('an unfinished visit produces no postcard after the visitor restarts', () async {
    await pair();
    await guest.actions.sendVisit(host.id, gift: VisitGift.shell);
    await guest.waitStarted.future;
    final oldWait = guest.finishWait;
    guest.restart();
    oldWait.complete();
    await guest.actions.sync();
    await host.actions.sync();
    expect(guest.state.outing, isNull);
    expect(guest.state.homecoming, isNull);
    expect(guest.state.postcards, isEmpty);
    expect(guest.state.neighbors.single.visitsToday, 0);
    expect(host.state.postcards, isEmpty);
  });
}
