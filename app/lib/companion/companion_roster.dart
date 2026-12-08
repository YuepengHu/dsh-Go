// Several companions on one phone (the pack store keeps the others on a
// shelf). Who she is goes with her: the name the person gave her and the
// persona they wrote are kept per character and put back when she returns.
// How she calls the person is about the person, so it stays as it is; so do
// memory and reminders, which are about the person too.

import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'companion_state.dart';

const _identityPrefix = 'companion_identity_v1:';

/// Whose name and persona the settings hold right now.
const _ownerKey = 'companion_identity_owner';

// While this marker names the active owner, her per-character backup is
// authoritative. The two active settings may have been only partly written.
const _switchFromKey = 'companion_identity_switch_from_v1';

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

/// Settings that can't be read or written (or a room already gone) leave
/// things as they are; the next arrival tries again.
Future<bool> _safely(Future<bool> Function() step) async {
  try {
    return await step();
  } on Object {
    // SharedPreferences updates its Dart cache before reporting a refused
    // native write. Later arrivals must read the acknowledged owner and marker.
    try {
      await (await SharedPreferences.getInstance()).reload();
    } on Object {
      // The next arrival will try again.
    }
    return false;
  }
}

typedef _CharacterIdentity = ({String? name, String custom});

_CharacterIdentity _savedIdentity(SharedPreferences prefs, String key) {
  Map<Object?, Object?>? saved;
  try {
    final raw = prefs.get('$_identityPrefix$key');
    final decoded = raw is String ? jsonDecode(raw) : null;
    if (decoded is Map) saved = decoded;
  } on FormatException {
    // An unreadable character backup falls back to her pack defaults.
  }
  final name = saved?['name'], custom = saved?['custom'];
  return (name: name is String ? name : null, custom: custom is String ? custom : '');
}

typedef CompanionIdentityReader = ({String? name, CompanionPersonaSettings persona}) Function(String? sourceKey);

/// Read each request's role at the point it is prepared. A selected pack can
/// already be in the room when its settings switch is pending or was refused.
/// The shared form of address stays current even when a role uses its backup.
Future<CompanionIdentityReader> companionIdentityReader(Ref ref) async {
  ref.read(companionNameProvider);
  await ref.read(companionPersonaProvider.notifier).ready;
  final prefs = await SharedPreferences.getInstance();
  return (sourceKey) {
    final active = ref.read(companionPersonaProvider);
    final owner = prefs.get(_ownerKey);
    if (sourceKey != null && owner is String && _usesRoleBackup(prefs, sourceKey, owner)) {
      final saved = _savedIdentity(prefs, sourceKey);
      return (name: saved.name, persona: CompanionPersonaSettings(custom: saved.custom, callMe: active.callMe));
    }
    // The first installed character inherits the existing settings.
    return (name: ref.read(companionNameProvider), persona: active);
  };
}

bool _usesRoleBackup(SharedPreferences prefs, String key, String? owner) =>
    owner != null && (key != owner || prefs.get(_switchFromKey) == owner);

/// The room and the settings route resolve a role through the same live reader.
final companionIdentityReaderProvider = FutureProvider<CompanionIdentityReader>(companionIdentityReader);

/// Bound to the role whose settings were opened, including any write still
/// pending when the user returns to the room or changes to another pack.
class CompanionIdentityEditor {
  CompanionIdentityEditor._(this._container, this._key, this._read, this._prefs);

  final ProviderContainer _container;
  final String? _key;
  final CompanionIdentityReader _read;
  final SharedPreferences _prefs;

  static Future<CompanionIdentityEditor> open(ProviderContainer container, String? key) async {
    final read = await container.read(companionIdentityReaderProvider.future);
    final prefs = await SharedPreferences.getInstance();
    await _queue;
    return CompanionIdentityEditor._(container, key, read, prefs);
  }

  ({String? name, CompanionPersonaSettings persona}) get value => _read(_key);

  Future<bool> save(String? name, CompanionPersonaSettings settings) =>
      _queue = _queue.then((_) => _safely(() => _save(name, settings)));

  Future<bool> _save(String? name, CompanionPersonaSettings settings) async {
    final owner = _prefs.getString(_ownerKey);
    final key = _key;
    final personas = _container.read(companionPersonaProvider.notifier);
    if (key != null && _usesRoleBackup(_prefs, key, owner)) {
      await _confirmed(_prefs.setString('$_identityPrefix$key', jsonEncode({'name': name, 'custom': settings.custom})));
      final active = _container.read(companionPersonaProvider);
      if (active.callMe != settings.callMe) {
        await personas.set(
          CompanionPersonaSettings(custom: active.custom, callMe: settings.callMe),
          requireSaved: true,
        );
      }
    } else {
      await _container.read(companionNameProvider.notifier).set(name, requireSaved: true);
      await personas.set(settings, requireSaved: true);
    }
    return true;
  }
}

Future<void> _confirmed(Future<bool> write) async {
  if (!await write) throw StateError('Companion identity was not saved');
}

Future<void> _restoreIdentity(WidgetRef ref, SharedPreferences prefs, String owner) async {
  final original = _savedIdentity(prefs, owner);
  final personas = ref.read(companionPersonaProvider.notifier);
  final callMe = ref.read(companionPersonaProvider).callMe;
  try {
    await ref.read(companionNameProvider.notifier).set(original.name, requireSaved: true);
  } finally {
    // Both live fields belong to the original character, including when
    // storage remains unavailable. Keep the marker until both writes succeed.
    await personas.set(CompanionPersonaSettings(custom: original.custom, callMe: callMe), requireSaved: true);
  }
}

Future<void> _recoverSwitch(WidgetRef ref, SharedPreferences prefs) async {
  final from = prefs.getString(_switchFromKey);
  if (from == null) return;
  if (prefs.getString(_ownerKey) == from) await _restoreIdentity(ref, prefs, from);
  await _confirmed(prefs.remove(_switchFromKey));
}

Future<bool> _adopt(WidgetRef ref, String key) async {
  final names = ref.read(companionNameProvider.notifier);
  final personas = ref.read(companionPersonaProvider.notifier);
  await personas.ready;
  final prefs = await SharedPreferences.getInstance();
  await _recoverSwitch(ref, prefs);
  final owner = prefs.getString(_ownerKey);
  if (owner == key) return false;
  if (owner == null) {
    await _confirmed(prefs.setString(_ownerKey, key));
    return false;
  }
  final persona = ref.read(companionPersonaProvider);
  final target = _savedIdentity(prefs, key);
  await _confirmed(
    prefs.setString(
      '$_identityPrefix$owner',
      jsonEncode({'name': ref.read(companionNameProvider), 'custom': persona.custom}),
    ),
  );
  await _confirmed(prefs.setString(_switchFromKey, owner));
  try {
    await names.set(target.name, requireSaved: true);
    await personas.set(CompanionPersonaSettings(custom: target.custom, callMe: persona.callMe), requireSaved: true);
    await _confirmed(prefs.setString(_ownerKey, key));
  } catch (_) {
    try {
      // Some platforms update their own process cache even on a negative disk
      // receipt. Reaffirm the source owner before releasing the checkpoint.
      await _confirmed(prefs.setString(_ownerKey, owner));
    } finally {
      await _restoreIdentity(ref, prefs, owner);
    }
    await _confirmed(prefs.remove(_switchFromKey));
    rethrow;
  }
  // The new owner is committed. A leftover marker names the old owner and
  // can be discarded on the next arrival.
  return true;
}

/// [key] left the phone: what was kept for her goes, and if the settings were
/// hers they go back to the defaults (how she calls the person stays).
Future<void> companionForgetIdentity(WidgetRef ref, String key) =>
    _queue = _queue.then((_) => _safely(() => _forget(ref, key)));

Future<bool> _forget(WidgetRef ref, String key) async {
  final prefs = await SharedPreferences.getInstance();
  await ref.read(companionPersonaProvider.notifier).ready;
  await _recoverSwitch(ref, prefs);
  await prefs.remove('$_identityPrefix$key');
  if (prefs.getString(_ownerKey) != key) return false;
  await prefs.remove(_ownerKey);
  final persona = ref.read(companionPersonaProvider);
  await ref.read(companionNameProvider.notifier).set(null);
  await ref.read(companionPersonaProvider.notifier).set(CompanionPersonaSettings(callMe: persona.callMe));
  return true;
}
