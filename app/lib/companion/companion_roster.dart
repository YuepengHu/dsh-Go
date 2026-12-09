// Several companions on one phone (the pack store keeps the others on a
// shelf). Who she is goes with her: the name the person gave her and the
// persona they wrote are kept per character and put back when she returns.
// How she calls the person is about the person, so it stays as it is; so do
// memory and reminders, which are about the person too.

import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_platform_interface.dart';

import 'companion_state.dart';
import 'social/companion_social_roster.dart';

const _identityPrefix = 'companion_identity_v1:';

/// Whose name and persona the settings hold right now.
const _ownerKey = 'companion_identity_owner';
const _handoffKey = 'companion_identity_handoff_v1';

/// Pending handoffs and owner reads. An idle queue holds no caller-zone future.
Future<void>? _queue;
final _failedWrite = Expando<({String key, Object? value})>();

Future<T> _enqueue<T>(Future<T> Function() work) {
  final next = (_queue ?? Future<void>.value()).then((_) => work());
  final tail = next.then<void>((_) {}, onError: (Object _) {});
  _queue = tail;
  return next.whenComplete(() {
    if (identical(_queue, tail)) _queue = null;
  });
}

Future<(SharedPreferences, Map<String, Object>)> _rosterPreferences() async {
  final prefs = await SharedPreferences.getInstance();
  final platform = SharedPreferencesStorePlatform.instance;
  final failed = _failedWrite[platform];
  if (failed != null) {
    // A failed commit may still change the native cache. An unrelated setter
    // can later flush that whole cache, so a Dart-only old-value view is unsafe.
    // Restore the failed key and require an acknowledgement before using it.
    final restored = switch (failed.value) {
      null => await prefs.remove(failed.key),
      String value => await prefs.setString(failed.key, value),
      bool value => await prefs.setBool(failed.key, value),
      int value => await prefs.setInt(failed.key, value),
      double value => await prefs.setDouble(failed.key, value),
      List value => await prefs.setStringList(failed.key, value.cast<String>()),
      _ => throw StateError('Unreadable companion identity setting.'),
    };
    if (!restored) throw StateError('Could not restore companion identity setting.');
    _failedWrite[platform] = null;
  }
  return (prefs, await platform.getAll());
}

// Every failed metadata write ends its handoff. The next queued entry repairs
// it first, so at most one unacknowledged key belongs to a platform instance.
Future<bool> _writeRoster(SharedPreferences prefs, String key, String? value, Object? previous) async {
  final platform = SharedPreferencesStorePlatform.instance;
  _failedWrite[platform] = (key: key, value: previous);
  final accepted = value == null ? await prefs.remove(key) : await prefs.setString(key, value);
  if (accepted) _failedWrite[platform] = null;
  return accepted;
}

/// Read a settled owner after resolving any known failed metadata write.
Future<String?> currentSocialRosterOwner() => _enqueue(() async {
  // The legacy writer updates its cache even when the platform rejects a
  // write. A separate snapshot also avoids reload replacing unrelated values
  // that an ordinary settings editor changed while this read was pending.
  final (_, stored) = await _rosterPreferences();
  final owner = stored['flutter.$_ownerKey'] as String?;
  if (owner == null) return null;
  final handoff = stored['flutter.$_handoffKey'];
  // A legacy installation has only the owner key. After an interrupted
  // handoff the active pack's arrival completes or supersedes the intent.
  if (handoff == null) return jsonEncode([0, owner]);
  final entry = _readHandoff(handoff);
  return entry != null && entry.target == owner ? jsonEncode([entry.serial, owner]) : null;
});

({int serial, String? target})? _readHandoff(Object? raw) {
  if (raw is! String) return null;
  try {
    final value = jsonDecode(raw);
    if (value is List && value.length == 2) {
      final serial = value[0];
      final target = value[1];
      if (serial is int && serial >= 0 && (target == null || target is String)) {
        return (serial: serial, target: target as String?);
      }
    }
  } on FormatException {
    // An incomplete setting is repaired on the next actual arrival.
  }
  return null;
}

/// Makes the name and persona settings [key]'s: whoever they belonged to
/// keeps hers for when she's back, and [key] gets what she had (none yet:
/// her pack's name and the default persona). The first character ever seen
/// simply owns what is there. True when they changed hands.
///
/// It runs wherever she arrives (a switch here, a Workshop install made
/// elsewhere, a restart after one was cut short), so the settings always
/// follow whoever is in the room.
Future<bool> companionAdoptIdentity(WidgetRef ref, String key) => _enqueue(() => _safely(() => _adopt(ref, key)));

// Record the target before updating either character's settings. Even if the
// controller sleeps through A -> B -> A it must reject its old confirmation.
Future<bool> _beginHandoff(SharedPreferences prefs, Object? raw, String? target) {
  final previous = raw == null ? 0 : _readHandoff(raw)?.serial ?? DateTime.now().microsecondsSinceEpoch;
  return _writeRoster(prefs, _handoffKey, jsonEncode([previous + 1, target]), raw);
}

/// Settings that can't be read or written (or a room already gone) leave
/// things as they are; the next arrival tries again.
Future<bool> _safely(Future<bool> Function() step) async {
  try {
    return await step();
  } on Object {
    return false;
  }
}

Future<bool> _adopt(WidgetRef ref, String key) async {
  final changes = ref.read(socialRosterChangeProvider.notifier);
  final names = ref.read(companionNameProvider.notifier);
  final personas = ref.read(companionPersonaProvider.notifier);
  await Future.wait([names.ready, personas.ready]);
  final (prefs, stored) = await _rosterPreferences();
  final owner = stored['flutter.$_ownerKey'] as String?;
  final raw = stored['flutter.$_handoffKey'];
  final handoff = _readHandoff(raw);
  final corrupt = raw != null && handoff == null;
  final incomplete = handoff != null && handoff.target != owner;
  if (owner == key && corrupt) {
    if (await _beginHandoff(prefs, raw, owner)) changes.changed();
    return false;
  }
  if (owner == key && !incomplete) return false;
  if (owner == null) {
    if (await _beginHandoff(prefs, raw, key) && await _writeRoster(prefs, _ownerKey, key, owner)) changes.changed();
    return false;
  }
  final persona = ref.read(companionPersonaProvider);
  if (!incomplete) {
    // Save the old settings before marking a handoff in progress. A restart
    // must never replace that snapshot with half of the incoming settings.
    final kept = await _writeRoster(
      prefs,
      '$_identityPrefix$owner',
      jsonEncode({'name': ref.read(companionNameProvider), 'custom': persona.custom}),
      stored['flutter.$_identityPrefix$owner'],
    );
    if (!kept) return false;
  }
  // Returning to the old owner cancels a partial handoff. Keep its target
  // distinct from owner until both settings have been restored.
  final restoringOwner = owner == key;
  if (!restoringOwner && !await _beginHandoff(prefs, raw, key)) return false;
  Map<Object?, Object?>? saved;
  try {
    final decoded = jsonDecode(stored['flutter.$_identityPrefix$key'] as String? ?? 'null');
    if (decoded is Map) saved = decoded;
  } on FormatException {
    // Unreadable: she starts as her pack has her.
  }
  if (!await names.setWithResult(saved?['name'] as String?)) return false;
  final nextPersona = CompanionPersonaSettings(custom: saved?['custom'] as String? ?? '', callMe: persona.callMe);
  if (!await personas.setWithResult(nextPersona)) return false;
  final committed = restoringOwner
      ? await _beginHandoff(prefs, raw, key)
      : await _writeRoster(prefs, _ownerKey, key, owner);
  if (!committed) return false;
  changes.changed();
  return true;
}

/// [key] left the phone: what was kept for her goes, and if the settings were
/// hers they go back to the defaults (how she calls the person stays).
Future<void> companionForgetIdentity(WidgetRef ref, String key) => _enqueue(() => _safely(() => _forget(ref, key)));

Future<bool> _forget(WidgetRef ref, String key) async {
  final changes = ref.read(socialRosterChangeProvider.notifier);
  final (prefs, stored) = await _rosterPreferences();
  if (!await _writeRoster(prefs, '$_identityPrefix$key', null, stored['flutter.$_identityPrefix$key'])) return false;
  if (stored['flutter.$_ownerKey'] != key) return false;
  if (!await _beginHandoff(prefs, stored['flutter.$_handoffKey'], null)) return false;
  final persona = ref.read(companionPersonaProvider);
  if (!await ref.read(companionNameProvider.notifier).setWithResult(null)) return false;
  final nextPersona = CompanionPersonaSettings(callMe: persona.callMe);
  if (!await ref.read(companionPersonaProvider.notifier).setWithResult(nextPersona)) return false;
  if (!await _writeRoster(prefs, _ownerKey, null, stored['flutter.$_ownerKey'])) return false;
  changes.changed();
  return true;
}
