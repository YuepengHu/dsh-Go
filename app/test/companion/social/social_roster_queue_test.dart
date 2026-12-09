import 'dart:async';
import 'dart:convert';

import 'package:dsh_app/companion/companion_roster.dart';
import 'package:dsh_app/companion/companion_state.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_platform_interface.dart';

class _HeldOwners extends InMemorySharedPreferencesStore {
  _HeldOwners() : super.empty();

  final writes = <String>[];
  final enteredFirst = Completer<void>();
  final enteredSecond = Completer<void>();
  final first = Completer<void>();
  final second = Completer<void>();
  Completer<void>? readEntered;
  Completer<void>? holdRead;

  @override
  Future<Map<String, Object>> getAll() async {
    final values = await super.getAll();
    final gate = holdRead;
    if (gate != null) {
      holdRead = null;
      readEntered!.complete();
      await gate.future;
    }
    return values;
  }

  @override
  Future<bool> setValue(String valueType, String key, Object value) async {
    if (key == 'flutter.companion_identity_owner') {
      writes.add(value as String);
      if (value == 'A') {
        enteredFirst.complete();
        await first.future;
      }
      if (value == 'B') {
        enteredSecond.complete();
        await second.future;
      }
    }
    return super.setValue(valueType, key, value);
  }
}

void main() {
  testWidgets('an owner read settles before a later handoff can begin', (tester) async {
    final previous = SharedPreferencesStorePlatform.instance;
    final disk = _HeldOwners();
    disk.first.complete();
    disk.second.complete();
    SharedPreferences.resetStatic();
    SharedPreferencesStorePlatform.instance = disk;
    addTearDown(() {
      SharedPreferences.resetStatic();
      SharedPreferencesStorePlatform.instance = previous;
    });
    late WidgetRef ref;
    await tester.pumpWidget(
      ProviderScope(
        child: Consumer(
          builder: (context, r, _) {
            ref = r;
            return const SizedBox.shrink();
          },
        ),
      ),
    );
    await companionAdoptIdentity(ref, 'A');
    final entered = disk.readEntered = Completer<void>();
    final gate = disk.holdRead = Completer<void>();
    addTearDown(() {
      if (!gate.isCompleted) gate.complete();
    });
    final owner = currentSocialRosterOwner();
    await tester.pump();
    expect(entered.isCompleted, isTrue);

    final adoption = companionAdoptIdentity(ref, 'B');
    await tester.pump();
    expect(disk.writes, ['A']);
    gate.complete();
    expect((jsonDecode((await owner)!) as List).last, 'A');
    expect(await adoption, isTrue);
    expect((jsonDecode((await currentSocialRosterOwner())!) as List).last, 'B');
    expect((await disk.getAll())['flutter.companion_identity_owner'], 'B');
  });

  testWidgets('a pending owner read preserves a later successful preference write', (tester) async {
    final previous = SharedPreferencesStorePlatform.instance;
    final disk = _HeldOwners();
    disk.first.complete();
    SharedPreferences.resetStatic();
    SharedPreferencesStorePlatform.instance = disk;
    addTearDown(() {
      SharedPreferences.resetStatic();
      SharedPreferencesStorePlatform.instance = previous;
    });
    late WidgetRef ref;
    await tester.pumpWidget(
      ProviderScope(
        child: Consumer(
          builder: (context, r, _) {
            ref = r;
            return const SizedBox.shrink();
          },
        ),
      ),
    );
    await companionAdoptIdentity(ref, 'A');
    final before = DateTime(2026, 12, 9, 9);
    final after = DateTime(2026, 12, 9, 10);
    await companionMarkSeen(before);
    final entered = disk.readEntered = Completer<void>();
    final gate = disk.holdRead = Completer<void>();
    addTearDown(() {
      if (!gate.isCompleted) gate.complete();
    });
    final owner = currentSocialRosterOwner();
    await tester.pump();
    expect(entered.isCompleted, isTrue);

    await companionMarkSeen(after);
    gate.complete();
    await owner;
    expect((await disk.getAll())['flutter.companion_last_seen'], after.millisecondsSinceEpoch);
    expect(await companionLastSeen(), after);
  });

  testWidgets('an earlier completion leaves later adoptions queued and owner reads wait for them', (tester) async {
    final previous = SharedPreferencesStorePlatform.instance;
    final disk = _HeldOwners();
    SharedPreferences.resetStatic();
    SharedPreferencesStorePlatform.instance = disk;
    addTearDown(() {
      SharedPreferences.resetStatic();
      SharedPreferencesStorePlatform.instance = previous;
    });
    late WidgetRef ref;
    await tester.pumpWidget(
      ProviderScope(
        child: Consumer(
          builder: (context, r, _) {
            ref = r;
            return const SizedBox.shrink();
          },
        ),
      ),
    );

    final a = companionAdoptIdentity(ref, 'A');
    final b = companionAdoptIdentity(ref, 'B');
    await disk.enteredFirst.future;
    expect(disk.writes, ['A']);
    disk.first.complete();
    expect(await a, isFalse);
    final secondIsParked = await Future.any([disk.enteredSecond.future.then((_) => true), b.then((_) => false)]);
    expect(secondIsParked, isTrue);
    expect(disk.writes, ['A', 'B']);

    final c = companionAdoptIdentity(ref, 'C');
    var readFinished = false;
    final owner = currentSocialRosterOwner().whenComplete(() {
      readFinished = true;
    });
    await tester.pump();
    expect(disk.writes, ['A', 'B']);
    expect(readFinished, isFalse);
    disk.second.complete();
    expect(await b, isTrue);
    expect(await c, isTrue);
    expect(disk.writes, ['A', 'B', 'C']);
    expect((await disk.getAll())['flutter.companion_identity_owner'], 'C');
    expect((jsonDecode((await owner)!) as List).last, 'C');
  });
}
