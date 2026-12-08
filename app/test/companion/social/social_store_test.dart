import 'dart:io';
import 'dart:typed_data';

import 'package:dsh_app/companion/social/social_store.dart';
import 'package:dsh_app/companion/social/social_types.dart';
import 'package:dsh_app/whale_island/whale_island_dna.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqlite3/sqlite3.dart';

const _me = SocialCard(fishId: 'me', fishName: '小蓝', ownerAlias: '岛主');
const _friend = SocialCard(fishId: 'friend', fishName: '小鲸', ownerAlias: '屋主');
final _at = DateTime(2026, 12, 9, 10);
final _frame = Uint8List.fromList([1, 2, 3]);
final _wire = <String, dynamic>{'updatedAtMs': 7, 'signature': 'example'};

VisitPostcard _post(String id, {bool sent = false, DateTime? at, SocialCard peer = _friend}) => VisitPostcard(
  id: id,
  kind: sent ? PostcardKind.sent : PostcardKind.received,
  guest: sent ? _me : peer,
  host: sent ? peer : _me,
  at: at ?? _at,
  report: '在门口喝了茶。',
  guestGift: '茶',
  hostGift: '石子',
  transcript: const [VisitLine(VisitSpeaker.host, '下次见。')],
  read: sent,
);

Matcher _failure(SocialFailure failure) => throwsA(isA<SocialException>().having((e) => e.failure, 'failure', failure));

void main() {
  late Directory root;
  late SocialStore store;
  void reopen() {
    store.close();
    store = SocialStore.open(root.path);
  }

  setUp(() {
    root = Directory.systemTemp.createTempSync('social-store-');
    store = SocialStore.open(root.path);
  });
  tearDown(() {
    store.close();
    root.deleteSync(recursive: true);
  });

  test('draft, settings, verified island and outstanding visibility survive reopening', () {
    const preview = SocialCard(
      fishId: 'me',
      fishName: '鲸鱼',
      ownerAlias: '',
      githubLogin: 'whale',
      island: SocialIsland(serialNo: 42, dna: WhaleIslandDna.defaultPreview, handle: 'whale'),
    );
    store.saveDraft(preview);
    reopen();
    expect(store.snapshot(_at).draft!.island!.dna.dnaHash, WhaleIslandDna.defaultPreview.dnaHash);
    store.savePublished(preview, _wire);
    final publish = store.pendingHosting!;
    store.setHidden(true);
    final hide = store.pendingHosting!;
    store.hostingApplied(publish);
    store.setSharePulse(false);
    store.setPace(const SocialPace(pace: VisitPace.custom, customDays: 5, perNeighborDailyCap: null));
    reopen();
    final state = store.snapshot(_at);
    expect(state.draft, isNull);
    expect(state.card!.island!.serialNo, 42);
    expect(store.ownWire, _wire);
    expect(state.hidden, isTrue);
    expect(state.sharePulse, isFalse);
    expect(state.pace.customDays, 5);
    expect(state.pace.perNeighborDailyCap, isNull);
    expect(store.pendingHosting, hide);
    store.hostingApplied(hide);
    expect(store.pendingHosting, isNull);
  });

  test('published updates coalesce, stop when hidden and cannot be cleared by late acknowledgements', () {
    store.issueInvite('code', _at.add(SocialStore.inviteLifetime));
    store.redeemInvite('code', _friend, _wire, _at, _frame);
    final confirmation = store.pendingMail().single.id;
    expect(store.nextDraftVariant(), 1);
    store.saveDraft(_me);
    reopen();
    expect(store.nextDraftVariant(), 2);
    expect(store.pendingMail(), hasLength(1));
    store.savePublished(
      _me,
      _wire,
      updates: {
        'friend': Uint8List.fromList([4]),
        'removed': _frame,
      },
    );
    final previous = store.pendingMail().last.id;
    store.savePublished(
      _me,
      _wire,
      updates: {
        'friend': Uint8List.fromList([5]),
      },
    );
    store.mailSent(previous);
    expect(store.pendingMail().map((m) => m.fishId), ['friend', 'friend']);
    expect(store.pendingMail().last.frame, [5]);
    store.setHidden(true);
    store.savePublished(_me, _wire, updates: {'friend': _frame});
    reopen();
    expect(store.pendingMail().single.id, confirmation);
  });

  test('pulse reservation survives restart, honors visibility and recovers after a backwards clock', () {
    final rev = store.revision;
    const interval = SocialStore.pulseInterval;
    expect(store.reservePulse(_at), Duration.zero);
    reopen();
    expect(store.reservePulse(_at), interval);
    final second = SocialStore.open(root.path);
    try {
      final boundary = _at.add(interval);
      expect(second.reservePulse(boundary.subtract(const Duration(milliseconds: 1))), const Duration(milliseconds: 1));
      expect(store.reservePulse(boundary), Duration.zero);
      expect(second.reservePulse(boundary), interval);
      final rolledBack = _at.subtract(const Duration(days: 2));
      expect(second.reservePulse(rolledBack), interval);
      reopen();
      expect(store.reservePulse(rolledBack.add(interval)), Duration.zero);
      expect(store.revision, rev);
      store.setSharePulse(false);
      expect(second.reservePulse(_at), interval);
      store.setSharePulse(true);
      store.setHidden(true);
      expect(second.reservePulse(_at), interval);
      store.setHidden(false);
      expect(second.reservePulse(_at), Duration.zero);
    } finally {
      second.close();
    }
  });

  test('only one transaction spends an invite; rejected, early and expired attempts add nothing', () {
    const other = SocialCard(fishId: 'other', fishName: '客人', ownerAlias: '');
    final end = _at.add(SocialStore.inviteLifetime);
    store.issueInvite('used', end);
    store.issueInvite('expired', end);
    expect(store.redeemInvite('used', other, _wire, _at.subtract(const Duration(milliseconds: 1)), _frame), isFalse);
    expect(store.redeemInvite('expired', other, _wire, end, _frame), isFalse);
    reopen();
    expect(store.redeemInvite('expired', other, _wire, end.subtract(const Duration(milliseconds: 1)), _frame), isFalse);
    expect(store.redeemInvite('used', _friend, _wire, _at, _frame), isTrue);
    final second = SocialStore.open(root.path);
    try {
      expect(second.redeemInvite('used', other, _wire, _at, _frame), isFalse);
      expect(second.neighborWire('other'), isNull);
      expect(second.snapshot(_at).neighbors.single.card.fishId, 'friend');
      expect(second.pendingMail().single.frame, orderedEquals(_frame));
      second.mailSent(second.pendingMail().single.id);
      expect(store.pendingMail(), isEmpty);
    } finally {
      second.close();
    }
  });

  test('failure to queue confirmation rolls back the spend and neighbor', () {
    store.issueInvite('token', _at.add(SocialStore.inviteLifetime));
    final connection = sqlite3.open('${root.path}/social.sqlite');
    try {
      connection.execute("CREATE TRIGGER fail_outbox BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'full'); END");
      expect(() => store.redeemInvite('token', _friend, _wire, _at, _frame), throwsA(isA<SqliteException>()));
      expect(store.neighborWire('friend'), isNull);
      connection.execute('DROP TRIGGER fail_outbox');
      expect(store.redeemInvite('token', _friend, _wire, _at, _frame), isTrue);
    } finally {
      connection.close();
    }
  });

  test('scanner persists sealed work before POST; deletion wins against a late completion', () {
    final id = store.stagePair(_friend, _wire, _at, _frame, token: 'code');
    reopen();
    expect(store.neighborWire('friend'), isNull);
    expect(store.stagePair(_friend, _wire, _at, _frame, token: 'code'), id);
    expect(store.pendingMail().single.frame, orderedEquals(_frame));
    store.mailSent(id);
    store.mailSent(id);
    expect(store.scannedInviteUsed('friend', 'code'), isTrue);
    expect(store.snapshot(_at).neighbors, hasLength(1));
    expect(() => store.stagePair(_friend, _wire, _at, _frame, token: 'code'), _failure(SocialFailure.inviteUsed));
    expect(
      () => store.stagePair(_friend, _wire, _at, _frame, token: 'other'),
      _failure(SocialFailure.alreadyNeighbors),
    );
    store.removeNeighbor('friend');
    final pending = store.stagePair(_friend, _wire, _at, _frame, token: 'fresh');
    store.removeNeighbor('friend', block: true);
    store.mailSent(pending);
    reopen();
    expect(store.isBlocked('friend'), isTrue);
    expect(store.neighborWire('friend'), isNull);
    expect(store.receivePostcard(_post('late')), isFalse);
    expect(() => store.stagePair(_friend, _wire, _at, _frame, token: 'more'), _failure(SocialFailure.neighborGone));
  });

  test('authenticated confirmation can promote only a staged peer with both matching keys', () {
    final wire = {..._wire, 'publicKey': 'exchange key', 'signingKey': 'signing key'};
    expect(store.confirmStagedPair(_friend, wire), isFalse);
    final id = store.stagePair(_friend, wire, _at, _frame, token: 'lost-reply');
    reopen();
    for (final key in ['publicKey', 'signingKey']) {
      expect(store.confirmStagedPair(_friend, {...wire, key: 'different'}), isFalse);
      expect(store.hasPendingMail(id), isTrue);
      expect(store.neighborWire('friend'), isNull);
    }
    final confirmed = {...wire, 'updatedAtMs': 8};
    expect(store.confirmStagedPair(_friend, confirmed), isTrue);
    expect(store.confirmStagedPair(_friend, confirmed), isFalse);
    expect(store.scannedInviteUsed('friend', 'lost-reply'), isTrue);
    expect(store.pendingMail(), isEmpty);
    store.mailSent(id);
    expect(store.neighborWire('friend'), confirmed);
  });

  test('visit completion charges once; local-midnight cap survives removal and clock rollback', () {
    final morning = DateTime(2026, 12, 9);
    final before = DateTime(2026, 12, 8, 23, 59, 59, 999);
    store.addNeighbor(_friend, _wire, before);
    store.finishVisit(_post('one', sent: true, at: before), _frame);
    store.finishVisit(_post('one', sent: true, at: before), _frame);
    expect(store.pendingMail(), hasLength(1));
    expect(
      () => store.finishVisit(_post('two', sent: true, at: before), _frame),
      _failure(SocialFailure.dailyCapReached),
    );
    expect(store.snapshot(morning).neighbors.single.visitsToday, 0);
    store.finishVisit(_post('two', sent: true, at: morning), _frame);
    store.removeNeighbor('friend');
    expect(store.pendingMail(), isEmpty);
    expect(store.lastVisitAt, morning);
    store.addNeighbor(_friend, _wire, morning);
    reopen();
    expect(store.snapshot(before).neighbors.single.visitsToday, 1);
    expect(store.snapshot(morning).neighbors.single.lastVisitAt, morning);
    expect(store.snapshot(morning).postcards, hasLength(2));
  });

  test('roster switch cancels outstanding invitations, retains journal, and records withdrawal', () {
    const scanned = SocialCard(fishId: 'scanned', fishName: '星', ownerAlias: '');
    store.bindIdentity(_me.fishId);
    store.savePublished(_me, _wire);
    final priorHosting = store.pendingHosting!;
    expect(store.reconcileRoster('first'), isFalse);
    expect(store.snapshot(_at).card!.fishId, _me.fishId);
    store.addNeighbor(_friend, _wire, _at);
    store.finishVisit(_post('completed', sent: true), _frame);
    final delivery = store.pendingMail().single.id;
    store.issueInvite('reply', _at.add(SocialStore.inviteLifetime));
    expect(store.redeemInvite('reply', _friend, _wire, _at, _frame), isTrue);
    final reply = store.pendingMail().last.id;
    final scanner = store.stagePair(scanned, _wire, _at, _frame, token: 'scanner');
    store.issueInvite('hosted', _at.add(SocialStore.inviteLifetime));
    store.savePublished(_me, _wire, updates: {'friend': _frame});
    expect(store.reconcileRoster('second'), isTrue);
    expect(store.hasPendingMail(scanner), isFalse);
    expect(store.hasPendingMail(reply), isFalse);
    expect(store.hasPendingMail(delivery), isTrue);
    expect(store.pendingMail(), hasLength(1));
    expect(store.redeemInvite('hosted', scanned, _wire, _at, _frame), isFalse);
    expect(store.needsRosterDraft, isTrue);
    expect(store.ownWire, isNull);
    expect(store.journalHost!.fishId, _me.fishId);
    expect(store.journalHost!.fishName, _me.fishName);
    expect(store.lastPublishedAtMs, 7);
    final desired = store.pendingHosting!;
    store.hostingApplied(priorHosting);
    expect(store.pendingHosting, desired);
    expect(store.snapshot(_at).postcards.single.id, 'completed');
    expect(store.reconcileRoster('first'), isTrue);
    reopen();
    expect(store.rosterGeneration, 2);
    expect(() => store.bindIdentity('someone-else'), throwsStateError);
    store.bindIdentity(_me.fishId);
    expect(store.needsRosterDraft, isTrue);
    store.saveDraft(_me);
    expect(store.snapshot(_at).draft!.localDraftGeneration, 2);
    expect(store.needsRosterDraft, isFalse);
    store.savePublished(_me, {..._wire, 'updatedAtMs': 8});
    expect(store.snapshot(_at).card!.localDraftGeneration, 2);
    expect(store.ownWire!.containsKey('draftGeneration'), isFalse);
    expect(store.snapshot(_at).postcards.single.guest.localDraftGeneration, isNull);
  });

  test('clock correction re-arms automatic scheduling without changing past visit history', () {
    store.addNeighbor(_friend, _wire, _at);
    final future = _at.add(const Duration(days: 42));
    store.finishVisit(_post('future', sent: true, at: future), _frame);
    expect(store.autoVisitAnchor(_at), _at);
    reopen();
    final nextDay = _at.add(const Duration(days: 1));
    expect(store.autoVisitAnchor(nextDay), _at);
    expect(store.snapshot(future).neighbors.single.visitsToday, 1);
    store.finishVisit(_post('clock-corrected', sent: true, at: nextDay), _frame);
    expect(store.lastVisitAt, future);
    expect(store.autoVisitAnchor(nextDay), nextDay);
  });

  test('card refresh and repeat reads leave the visible revision unchanged', () {
    store.addNeighbor(_friend, _wire, _at);
    final start = store.revision;
    expect(store.updateNeighbor(_friend, _wire), isFalse);
    for (var i = 0; i < 20; i++) {
      store.snapshot(_at);
      store.setHidden(false);
      store.setSharePulse(true);
    }
    expect(store.revision, start);
    expect(store.updateNeighbor(_friend.copyWith(fishName: '新名字'), {..._wire, 'updatedAtMs': 8}), isTrue);
    expect(store.revision, greaterThan(start));
    expect(store.updateNeighbor(_friend, _wire), isFalse);
    expect(store.snapshot(_at).neighbors.single.card.fishName, '新名字');
  });

  test('sender-scoped receipts survive trimming; keeps and read flags survive duplicate delivery', () {
    const another = SocialCard(fishId: 'else', fishName: '星', ownerAlias: '');
    store.addNeighbor(_friend, _wire, _at);
    store.addNeighbor(another, _wire, _at);
    expect(store.receivePostcard(_post('same')), isTrue);
    final mine = store.snapshot(_at).postcards.single.id;
    store.keepPostcard(mine);
    store.markRead(mine);
    expect(store.receivePostcard(_post('same', peer: another)), isTrue);
    for (var i = 0; i < SocialStore.recentPostcards + 1; i++) {
      store.receivePostcard(_post('post-$i'));
    }
    reopen();
    expect(store.receivePostcard(_post('same', peer: another)), isFalse);
    expect(store.receivePostcard(_post('same')), isFalse);
    final journal = store.snapshot(_at).postcards;
    expect(journal, hasLength(SocialStore.recentPostcards + 1));
    final kept = journal.singleWhere((p) => p.kept);
    expect(kept.id, mine);
    expect(kept.read, isTrue);
    expect(kept.transcript.single.speaker, VisitSpeaker.host);
  });
}
