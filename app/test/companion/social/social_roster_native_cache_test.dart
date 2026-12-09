import 'dart:typed_data';

import 'package:dsh_app/companion/companion_roster.dart';
import 'package:dsh_app/companion/companion_state.dart';
import 'package:dsh_app/companion/social/social_store.dart';
import 'package:dsh_app/companion/social/social_types.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_platform_interface.dart';
import 'package:sqlite3/sqlite3.dart';

const _owner = 'flutter.companion_identity_owner';
const _marker = 'flutter.companion_identity_handoff_v1';
const _initial = <String, Object>{
  _owner: 'A',
  _marker: '[9,"A"]',
  'flutter.companion_name': '阿蓝',
  'flutter.companion_persona_v1': '{"custom":"散步","callMe":"屋主"}',
  'flutter.companion_identity_v1:B': '{"name":"阿白","custom":"唱歌"}',
};

enum _Failure { reject, throwAfterMemory }

// Source-derived Android legacy boundary, not an Android runtime. commit()
// changes the native map before writing the file; getAll() sees that map even
// after a false result. A later successful setter writes the entire map.
class _NativePreferences extends InMemorySharedPreferencesStore {
  _NativePreferences([Map<String, Object> values = _initial]) : committed = Map.of(values), super.withData(values);

  Map<String, Object> committed;
  final failures = <String, List<_Failure>>{};

  Future<bool> _commit(String operation) async {
    final pending = failures[operation];
    if (pending != null && pending.isNotEmpty) {
      if (pending.removeAt(0) == _Failure.throwAfterMemory) throw StateError('Commit failed after memory changed.');
      return false;
    }
    committed = await super.getAll();
    return true;
  }

  @override
  Future<bool> setValue(String valueType, String key, Object value) async {
    await super.setValue(valueType, key, value);
    return _commit('set $key');
  }

  @override
  Future<bool> remove(String key) async {
    await super.remove(key);
    return _commit('remove $key');
  }
}

Future<WidgetRef> _open(WidgetTester tester, _NativePreferences storage) async {
  await tester.pumpWidget(const SizedBox.shrink());
  SharedPreferences.resetStatic();
  SharedPreferencesStorePlatform.instance = storage;
  late WidgetRef ref;
  await tester.pumpWidget(
    ProviderScope(
      child: Consumer(
        builder: (_, r, _) {
          ref = r;
          return const SizedBox.shrink();
        },
      ),
    ),
  );
  await ref.read(companionNameProvider.notifier).ready;
  await ref.read(companionPersonaProvider.notifier).ready;
  return ref;
}

final _now = DateTime(2026, 12, 9, 10);

SocialStore _waitingPair(String? owner) {
  final store = SocialStore(sqlite3.openInMemory());
  addTearDown(store.close);
  store.reconcileRoster(owner);
  const card = SocialCard(fishId: 'me', fishName: '阿蓝', ownerAlias: '');
  const peer = SocialCard(fishId: 'peer', fishName: '阿白', ownerAlias: '');
  const wire = {'updatedAtMs': 1};
  store.savePublished(card, wire);
  store.hostingApplied(store.pendingHosting!);
  store.stagePair(peer, wire, _now, Uint8List.fromList([1]), token: 'code');
  return store;
}

void _expectWaitingPair(SocialStore store) {
  final state = store.snapshot(_now);
  expect([state.card?.fishId, ...state.pendingPairs.map((p) => p.card.fishId)], ['me', 'peer']);
}

void main() {
  late SharedPreferencesStorePlatform previous;
  setUp(() => previous = SharedPreferencesStorePlatform.instance);
  tearDown(() {
    SharedPreferences.resetStatic();
    SharedPreferencesStorePlatform.instance = previous;
  });

  testWidgets('repair a failed marker after an ordinary setter flushes it to the file', (tester) async {
    final storage = _NativePreferences();
    final ref = await _open(tester, storage);
    final owner = await currentSocialRosterOwner();
    final store = _waitingPair(owner);
    storage.failures['set $_marker'] = [_Failure.reject];
    expect(await companionAdoptIdentity(ref, 'B'), isFalse);
    expect(storage.committed[_marker], '[9,"A"]');
    expect((await storage.getAll())[_marker], '[10,"B"]');

    await companionMarkSeen(_now);
    expect(storage.committed[_marker], '[10,"B"]');
    store.reconcileRoster(await currentSocialRosterOwner());
    _expectWaitingPair(store);
    expect(await currentSocialRosterOwner(), owner);
    expect(storage.committed[_marker], '[9,"A"]');
    expect(await companionLastSeen(), _now);
    expect(storage.committed['flutter.companion_last_seen'], _now.millisecondsSinceEpoch);
  });

  testWidgets('repair a failed owner commit before retrying the same arrival', (tester) async {
    final storage = _NativePreferences();
    final ref = await _open(tester, storage);
    storage.failures['set $_owner'] = [_Failure.reject];
    expect(await companionAdoptIdentity(ref, 'B'), isFalse);
    expect(storage.committed[_owner], 'A');
    expect((await storage.getAll())[_owner], 'B');
    await companionMarkSeen(_now);
    expect(storage.committed[_owner], 'B');

    expect(await currentSocialRosterOwner(), isNull);
    expect(storage.committed[_owner], 'A');
    expect(await companionAdoptIdentity(ref, 'B'), isTrue);
    expect(storage.committed[_owner], 'B');
    expect(await currentSocialRosterOwner(), isNotNull);
  });

  testWidgets('failed and throwing repairs keep the old card until restoration is acknowledged', (tester) async {
    final storage = _NativePreferences();
    final ref = await _open(tester, storage);
    final owner = await currentSocialRosterOwner();
    final store = _waitingPair(owner);
    storage.failures['set $_marker'] = [_Failure.reject, _Failure.reject, _Failure.throwAfterMemory];
    expect(await companionAdoptIdentity(ref, 'B'), isFalse);
    await companionMarkSeen(_now);
    expect(storage.committed[_marker], '[10,"B"]');

    Future<void> reconcile() async => store.reconcileRoster(await currentSocialRosterOwner());
    await expectLater(reconcile(), throwsStateError);
    expect((await storage.getAll())[_marker], '[9,"A"]');
    expect(storage.committed[_marker], '[10,"B"]');
    _expectWaitingPair(store);
    await expectLater(reconcile(), throwsStateError);
    expect(storage.committed[_marker], '[10,"B"]');
    _expectWaitingPair(store);
    await reconcile();
    _expectWaitingPair(store);
    expect(await currentSocialRosterOwner(), owner);
    expect(storage.committed[_marker], '[9,"A"]');
  });

  testWidgets('a failed native owner removal remains retryable', (tester) async {
    final storage = _NativePreferences();
    final ref = await _open(tester, storage);
    storage.failures['remove $_owner'] = [_Failure.reject];
    await companionForgetIdentity(ref, 'A');
    expect(storage.committed[_owner], 'A');
    expect((await storage.getAll())[_owner], isNull);
    expect(await currentSocialRosterOwner(), isNull);
    expect(storage.committed[_owner], 'A');
    await companionForgetIdentity(ref, 'A');
    expect(storage.committed[_owner], isNull);
  });
}
