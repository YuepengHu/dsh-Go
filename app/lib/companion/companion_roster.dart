// Several companions on one phone (the pack store keeps the others on a
// shelf). Who she is goes with her: the name the person gave her and the
// persona they wrote are kept per character and put back when she returns.
// How she calls the person is about the person, so it stays as it is; so do
// memory and reminders, which are about the person too.

import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'companion_state.dart';
import 'social/companion_social_roster.dart';

const _identityPrefix = 'companion_identity_v1:';

/// Whose name and persona the settings hold right now.
const _ownerKey = 'companion_identity_owner';

/// One handoff at a time: a second switch waits for the first to finish.
Future<bool> _queue = Future.value(false);

/// Makes the name and persona settings [key]'s: whoever they belonged to
/// keeps hers for when she's back, and [key] gets what she had (none yet:
/// her pack's name and the default persona). The first character ever seen
/// simply owns what is there. True when they changed hands.
///
/// It runs wherever she arrives (a switch here, a Workshop install made
/// elsewhere, a restart after one was cut short), so the settings always
/// follow whoever is in the room.
Future<bool> companionAdoptIdentity(WidgetRef ref, String key) =>
    _queue = _queue.then((_) => _safely(() => _adopt(ref, key)));

// Record the target before updating either character's settings. Even if the
// controller sleeps through A -> B -> A it must reject its old confirmation.
Future<bool> _beginHandoff(SharedPreferences prefs, String? target) {
  final raw = prefs.get(_handoffKey);
  final previous = raw == null ? 0 : _readHandoff(raw)?.serial ?? DateTime.now().microsecondsSinceEpoch;
  return prefs.setString(_handoffKey, jsonEncode([previous + 1, target]));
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
  final prefs = await SharedPreferences.getInstance();
  final owner = prefs.getString(_ownerKey);
  final raw = prefs.get(_handoffKey);
  final handoff = _readHandoff(raw);
  final corrupt = raw != null && handoff == null;
  final incomplete = handoff != null && handoff.target != owner;
  if (owner == key && corrupt) {
    if (await _beginHandoff(prefs, owner)) changes.changed();
    return false;
  }
  if (owner == key && !incomplete) return false;
  if (owner == null) {
    if (await _beginHandoff(prefs, key) && await prefs.setString(_ownerKey, key)) changes.changed();
    return false;
  }
  final persona = ref.read(companionPersonaProvider);
  if (!incomplete) {
    // Save the old settings before marking a handoff in progress. A restart
    // must never replace that snapshot with half of the incoming settings.
    if (!await prefs.setString(
      '$_identityPrefix$owner',
      jsonEncode({'name': ref.read(companionNameProvider), 'custom': persona.custom}),
    )) return false;
  }
  // Returning to the old owner cancels a partial handoff. Keep its target
  // distinct from owner until both settings have been restored.
  final restoringOwner = owner == key;
  if (!restoringOwner && !await _beginHandoff(prefs, key)) return false;
  Map<Object?, Object?>? saved;
  try {
    final decoded = jsonDecode(prefs.getString('$_identityPrefix$key') ?? 'null');
    if (decoded is Map) saved = decoded;
  } on FormatException {
    // Unreadable: she starts as her pack has her.
  }
  if (!await names.setWithResult(saved?['name'] as String?)) return false;
  final nextPersona = CompanionPersonaSettings(custom: saved?['custom'] as String? ?? '', callMe: persona.callMe);
  if (!await personas.setWithResult(nextPersona)) return false;
  final committed = restoringOwner ? await _beginHandoff(prefs, key) : await prefs.setString(_ownerKey, key);
  if (!committed) return false;
  changes.changed();
  return true;
}

/// [key] left the phone: what was kept for her goes, and if the settings were
/// hers they go back to the defaults (how she calls the person stays).
Future<void> companionForgetIdentity(WidgetRef ref, String key) =>
    _queue = _queue.then((_) => _safely(() => _forget(ref, key)));

Future<bool> _forget(WidgetRef ref, String key) async {
  final changes = ref.read(socialRosterChangeProvider.notifier);
  final prefs = await SharedPreferences.getInstance();
  await prefs.remove('$_identityPrefix$key');
  if (prefs.getString(_ownerKey) != key) return false;
  if (!await _beginHandoff(prefs, null)) return false;
  final persona = ref.read(companionPersonaProvider);
  if (!await ref.read(companionNameProvider.notifier).setWithResult(null)) return false;
  final nextPersona = CompanionPersonaSettings(callMe: persona.callMe);
  if (!await ref.read(companionPersonaProvider.notifier).setWithResult(nextPersona)) return false;
  if (!await prefs.remove(_ownerKey)) return false;
  changes.changed();
  return true;
}
