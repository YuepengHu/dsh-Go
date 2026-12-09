import 'dart:async';

import 'package:dsh_app/companion/companion_voice_source.dart';
import 'package:dsh_app/companion/social/social_identity.dart';
import 'package:dsh_app/remote/secret_store.dart';
import 'package:dsh_app/state/provider_keys.dart';
import 'package:dsh_app/state/settings_state.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _channel = MethodChannel('plugins.it_nomads.com/flutter_secure_storage');
const _defaultPrefix = 'VGhpcyBpcyB0aGUgcHJlZml4IGZvciBhIHNlY3VyZSBzdG9yYWdlCg';

// The locked Android plugin caches the first configuration per namespace and
// prefix. With resetOnError, a failed read deletes that entry and retries; a
// failed readAll deletes every entry with the prefix. Model that boundary while
// exercising the app and plugin's real Dart option selection and MethodChannel.
// This does not execute Android encryption or filesystem persistence.
class _AndroidStorage {
  _AndroidStorage(Map<String, String> initial) : values = Map.of(initial) {
    _namespaces['FlutterSecureStorage|$_defaultPrefix'] = values;
  }

  final Map<String, String> values;
  final corrupt = <String>{};
  final _namespaces = <String, Map<String, String>>{};
  final _reset = <String, bool>{};
  int resets = 0;
  int writes = 0;

  Future<Object?> call(MethodCall call) async {
    final args = (call.arguments as Map).cast<String, Object?>();
    final options = (args['options'] as Map).cast<String, String>();
    final namespace = options['storageNamespace'] ?? '';
    final name = namespace.isEmpty ? 'FlutterSecureStorage' : namespace;
    final rawPrefix = options['preferencesKeyPrefix'] ?? '';
    final prefix = rawPrefix.isEmpty ? _defaultPrefix : rawPrefix;
    final data = _namespaces.putIfAbsent('$name|$prefix', () => {});
    final cache = '${namespace.isEmpty ? name : 'ns:$name'}|$prefix';
    final reset = _reset.putIfAbsent(cache, () => options['resetOnError'] == 'true');
    final key = args['key'] as String?;

    bool unreadable(String key) => identical(data, values) && data.containsKey(key) && corrupt.contains(key);
    void fail() => throw PlatformException(code: 'Exception encountered', message: 'Synthetic decryption failure');

    switch (call.method) {
      case 'read':
        if (unreadable(key!)) {
          if (!reset) fail();
          resets++;
          data.remove(key);
        }
        return data[key];
      case 'readAll':
        if (data.keys.any(unreadable)) {
          if (!reset) fail();
          resets++;
          data.clear();
        }
        return Map<String, String>.of(data);
      case 'write':
        writes++;
        data[key!] = args['value'] as String;
        corrupt.remove(key);
        return null;
      case 'delete':
        data.remove(key);
        corrupt.remove(key);
        return null;
      default:
        throw UnsupportedError(call.method);
    }
  }
}

Future<void> _loadSettings(ProviderContainer container) {
  final loaded = Completer<void>();
  container.listen(settingsProvider, (_, next) {
    if (next.loaded && !loaded.isCompleted) loaded.complete();
  }, fireImmediately: true);
  return loaded.future;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late SocialIdentity original;
  late _AndroidStorage storage;
  late ProviderContainer container;

  setUp(() async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    SharedPreferences.setMockInitialValues({});
    final seed = MemorySecretStore();
    original = await SocialIdentity.load(seed);
    storage = _AndroidStorage({
      ...seed.values,
      'deepseek_api_key': 'synthetic-api-key',
      'provider_key_custom': 'synthetic-provider-key',
      'companion_voice_preset_keys': '{}',
      'companion_voice_openai_key': 'synthetic-voice-key',
      'companion_voice_custom_headers': '{}',
    });
    messenger.setMockMethodCallHandler(_channel, storage.call);
    container = ProviderContainer();
  });
  tearDown(() {
    container.dispose();
    messenger.setMockMethodCallHandler(_channel, null);
    debugDefaultTargetPlatformOverride = null;
  });

  for (final first in ['settings', 'voice']) {
    test('identity read failure preserves saved keys when $first initializes Android storage first', () async {
      if (first == 'settings') {
        await _loadSettings(container);
      } else {
        await container.read(companionVoiceSettingsProvider.notifier).ready();
      }
      final before = Map<String, String>.of(storage.values);
      final secrets = container.read(socialIdentityStoreProvider);
      storage.corrupt.add(socialIdentityKey);
      await expectLater(SocialIdentity.load(secrets), throwsA(isA<PlatformException>()));
      expect(mapEquals(storage.values, before), isTrue);
      expect(storage.resets, 0);
      expect(storage.writes, 0);

      storage.corrupt.clear();
      final retried = await SocialIdentity.load(secrets);
      expect(retried.fishId, original.fishId);
      expect(retried.signingKey, original.signingKey);
      expect(retried.publicKey, original.publicKey);
      expect(storage.writes, 0);
    });
  }

  test('settings can fall back to a readable API key without erasing identity or other credentials', () async {
    final before = Map<String, String>.of(storage.values);
    storage.corrupt.add('provider_key_custom');
    await _loadSettings(container);
    final settings = container.read(settingsProvider);
    expect(settings.loaded, isTrue);
    expect(settings.apiKey, 'synthetic-api-key');
    expect(settings.customProviderIds, isEmpty);
    expect(mapEquals(storage.values, before), isTrue);
    expect(storage.resets, 0);

    final restored = await SocialIdentity.load(container.read(socialIdentityStoreProvider));
    expect(restored.fishId, original.fishId);
    const providers = SecureProviderKeyVault();
    await expectLater(providers.readAll(), throwsA(isA<PlatformException>()));
    expect(mapEquals(storage.values, before), isTrue);
    await providers.delete('custom');
    expect(mapEquals(storage.values, {...before}..remove('provider_key_custom')), isTrue);
    await providers.write('custom', 'replacement-provider-key');
    expect(await providers.readAll(), {'custom': 'replacement-provider-key'});
    expect(storage.values[socialIdentityKey] == before[socialIdentityKey], isTrue);

    final remote = SecureSecretStore();
    await remote.write('ssh.test.password', 'synthetic-password');
    expect(storage.values['remote.ssh.test.password'], 'synthetic-password');
    storage.corrupt.add('remote.ssh.test.password');
    await expectLater(remote.read('ssh.test.password'), throwsA(isA<PlatformException>()));
    expect(storage.values['remote.ssh.test.password'], 'synthetic-password');
    await remote.delete('ssh.test.password');
    expect(await remote.read('ssh.test.password'), isNull);
    expect(storage.values[socialIdentityKey] == before[socialIdentityKey], isTrue);
    expect(storage.resets, 0);
  });
}
