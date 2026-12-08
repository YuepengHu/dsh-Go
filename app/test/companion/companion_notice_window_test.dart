import 'dart:async';
import 'dart:ffi';
import 'dart:io';

import 'package:dsh_app/companion/companion_elapsed_clock.dart';
import 'package:dsh_app/companion/companion_notice_triage.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqlite3/sqlite3.dart';

import 'companion_notice_triage_test.dart' show FakeCompanionNotices;

class _PendingChannel extends FakeCompanionNotices {
  static const wire = MethodChannel('test/companion-notice-window');
  final native = CompanionNoticeChannel(wire);

  @override
  Future<List<CompanionNoticePending>> pending() => native.pending();
}

class _Counter implements CompanionNoticeModelTransport {
  final calls = <String>[];

  @override
  bool get configured => true;

  @override
  void cancel() {}

  @override
  Future<List<CompanionNoticeDecision>> classify(
    CompanionNoticeBatch batch, {
    required bool Function() current,
    required Future<bool> Function() authorize,
    required bool Function() reserve,
    required String Function(String kind, String value) fingerprint,
  }) async {
    if (current() && await authorize() && reserve()) calls.add(batch.items.single.key);
    return [];
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  for (final forward in [false, true]) {
    test('a wall correction while awaiting pending preserves notice age (forward=$forward)', () async {
      final ticks = CompanionBootTimeClock.open();
      final age = Duration(seconds: forward ? 1 : 21);
      var wall = DateTime(2026, 12, 9);
      final published = wall.subtract(age);
      final channel = _PendingChannel();
      final counter = _Counter();
      final sampled = Completer<void>();
      final returned = Completer<void>();
      final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final first = ticks.readMilliseconds() - age.inMilliseconds;
      messenger.setMockMethodCallHandler(_PendingChannel.wire, (call) async {
        expect(call.method, 'notices.pending');
        final at = wall.millisecondsSinceEpoch - (ticks.readMilliseconds() - first);
        if (!sampled.isCompleted) {
          sampled.complete();
          await returned.future;
        }
        return [
          if (channel.inbox.isNotEmpty) {'pkg': 'a', 'key': 'key', 'atMs': at, 'queuedElapsedMs': first},
        ];
      });
      final triage = CompanionNoticeTriage(
        channel: channel,
        rate: CompanionNoticeRate(sqlite3.openInMemory()),
        model: counter,
        deliver: (_) {},
        onFailure: (_) {},
        now: () => wall,
      );
      try {
        channel.post('a', 'key', published, '消息');
        triage.start();
        await sampled.future.timeout(const Duration(seconds: 3));
        wall = wall.add(Duration(hours: forward ? 1 : -1));
        returned.complete();
        await pumpEventQueue();
        expect(counter.calls, forward ? isEmpty : ['key']);
        triage.wake();
        await pumpEventQueue();
        expect(counter.calls, forward ? isEmpty : ['key']);
      } finally {
        if (!returned.isCompleted) returned.complete();
        await triage.close();
        await channel.events.close();
        messenger.setMockMethodCallHandler(_PendingChannel.wire, null);
      }
    }, skip: !CompanionBootTimeClock.supportsAbi(Abi.current()) ? 'Requires native Android/Linux BOOTTIME' : false);
  }
}
