import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Saved credentials cannot be decrypted, or their system key is unusable.
/// I/O and temporary authentication failures do not request a destructive reset.
bool credentialsUnreadable(Object? error) {
  if (error is! PlatformException) return false;
  if (const {'secrets_unreadable', 'secrets_key_missing', 'secrets_key_unusable'}.contains(error.code)) return true;
  // flutter_secure_storage 11.2.0 sends the Java stack trace in details.
  if (error.code != 'Exception encountered' || error.details is! String) return false;
  final trace = error.details as String;
  if (trace.contains('android.security.keystore.UserNotAuthenticatedException') ||
      trace.contains('android.security.keystore.KeyNotYetValidException')) {
    return false;
  }
  if (_androidCryptoFailure.hasMatch(trace)) return true;
  const ciphers = 'com.it_nomads.fluttersecurestorage.ciphers.';
  if (trace.contains('java.lang.IllegalArgumentException: bad base-64') &&
      trace.contains('android.util.Base64.decode(') &&
      (trace.contains('${ciphers}StorageCipherImplementationGCM.<init>(') ||
          trace.contains('com.it_nomads.fluttersecurestorage.FlutterSecureStorage.decodeRawValue('))) {
    return true;
  }
  if (trace.contains('java.lang.ArrayIndexOutOfBoundsException:') &&
      trace.contains('${ciphers}StorageCipherImplementationGCM.decrypt(')) {
    return true;
  }
  return trace.contains('${ciphers}KeyCipherImplementationRSAOAEP.') && _androidMissingKey.hasMatch(trace);
}

final _androidCryptoFailure = RegExp(
  r'^(?:Caused by: )?(?:javax\.crypto\.(?:AEADBadTag|BadPadding|IllegalBlockSize)Exception|'
  r'java\.security\.(?:InvalidKey|UnrecoverableKey)Exception|'
  r'android\.security\.keystore\.KeyPermanentlyInvalidatedException)(?::|$)',
  multiLine: true,
);
final _androidMissingKey = RegExp(
  r'^(?:Caused by: )?java\.lang\.Exception: (?:No (?:key|certificate) found under alias: |Not an instance of a PrivateKey)',
  multiLine: true,
);

/// Secret-storage operations and explicit Android/OH credential recovery.
///
/// OH uses the app's HUKS channel. Default Android calls disable automatic
/// credential resets; on iOS an item stays on this device instead of following a
/// backup to the next one. Explicit injections keep their own platform options.
class AppSecureStorage {
  const AppSecureStorage([this._injected]) : _platform = null;

  const AppSecureStorage.forPlatform(String operatingSystem, [this._injected]) : _platform = operatingSystem;

  final FlutterSecureStorage? _injected;
  final String? _platform;
  static const _channel = MethodChannel('dsh/secrets');
  static const _androidChannel = MethodChannel('plugins.it_nomads.com/flutter_secure_storage');

  bool get _ohos => _injected == null && (_platform ?? Platform.operatingSystem) == 'ohos';
  bool get _android => _injected == null && (_platform ?? Platform.operatingSystem) == 'android';
  FlutterSecureStorage get _fallback =>
      _injected ??
      const FlutterSecureStorage(
        aOptions: AndroidOptions(resetOnError: false),
        iOptions: IOSOptions(accessibility: KeychainAccessibility.unlocked_this_device),
      );

  Future<String?> read({required String key}) async {
    if (!_ohos) return _fallback.read(key: key);
    final value = await _channel.invokeMethod<Object?>('read', {'key': key});
    if (value == null || value is String) return value as String?;
    throw const FormatException('Invalid secret-storage response');
  }

  Future<void> write({required String key, required String? value}) async {
    if (!_ohos) return _fallback.write(key: key, value: value);
    if (value == null) return delete(key: key);
    await _channel.invokeMethod<void>('write', {'key': key, 'value': value});
  }

  Future<void> delete({required String key}) async {
    if (!_ohos) return _fallback.delete(key: key);
    await _channel.invokeMethod<void>('delete', {'key': key});
  }

  /// Call only after the user confirms clearing all locally saved credentials.
  /// Native recovery keeps host configuration and shares the read/write queue.
  Future<void> recover({required bool confirmed}) async {
    if (!_ohos && !_android) throw UnsupportedError('Credential recovery requires the default Android or OHOS store');
    if (!confirmed) throw ArgumentError.value(confirmed, 'confirmed', 'Explicit confirmation required');
    await (_android ? _androidChannel : _channel).invokeMethod<void>('recover', {'confirmed': true});
  }

  Future<Map<String, String>> readAll() async {
    if (!_ohos) return _fallback.readAll();
    final value = await _channel.invokeMethod<Object?>('readAll');
    if (value is! Map) throw const FormatException('Invalid secret-storage response');
    final result = <String, String>{};
    for (final entry in value.entries) {
      if (entry.key is! String || entry.value is! String) {
        throw const FormatException('Invalid secret-storage response');
      }
      result[entry.key as String] = entry.value as String;
    }
    return result;
  }
}
