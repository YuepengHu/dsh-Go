import 'package:dsh_app/companion/companion_voice_source.dart';
import 'package:dsh_app/secrets/secure_storage.dart';
import 'package:dsh_app/state/android_features.dart';
import 'package:dsh_app/state/credential_recovery.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _channel = MethodChannel('plugins.it_nomads.com/flutter_secure_storage');
const _cipher = 'com.it_nomads.fluttersecurestorage.ciphers.StorageCipherImplementationGCM';
const _rsa = 'com.it_nomads.fluttersecurestorage.ciphers.KeyCipherImplementationRSAOAEP';

PlatformException _androidError(String details) =>
    PlatformException(code: 'Exception encountered', message: details.split('\n').first, details: details);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    SharedPreferences.setMockInitialValues({});
  });
  tearDown(() {
    messenger.setMockMethodCallHandler(_channel, null);
    debugDefaultTargetPlatformOverride = null;
  });

  test('Android defaults preserve saved credentials on read and readAll errors', () async {
    final saved = {'saved': 'credential'};
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(_channel, (call) async {
      calls.add(call);
      final options = (call.arguments as Map)['options'] as Map;
      // Model the locked plugin's destructive option, not Android cryptography.
      if (options['resetOnError'] == 'true') {
        saved.clear();
        return call.method == 'readAll' ? <String, String>{} : null;
      }
      throw _androidError(
        'javax.crypto.AEADBadTagException: tag mismatch\n\tat $_cipher.decrypt(StorageCipherImplementationGCM.java:114)',
      );
    });
    final container = ProviderContainer();
    addTearDown(container.dispose);
    await container.read(companionVoiceSettingsProvider.notifier).ready();
    const store = AppSecureStorage.forPlatform('android');
    await expectLater(store.read(key: 'saved'), throwsA(isA<PlatformException>()));
    await expectLater(store.readAll(), throwsA(isA<PlatformException>()));
    expect(calls.length, greaterThanOrEqualTo(3));
    for (final call in calls) {
      final options = (call.arguments as Map)['options'] as Map;
      expect(options['resetOnError'], 'false');
      expect(options['storageNamespace'], anyOf(isNull, ''));
    }
    expect(saved, {'saved': 'credential'});
  });

  test('Android unreadable classification follows decryption and permanent key failures', () {
    final unreadable = [
      'javax.crypto.AEADBadTagException: tag mismatch',
      'javax.crypto.BadPaddingException: unable to decrypt',
      'javax.crypto.IllegalBlockSizeException: invalid ciphertext',
      'java.security.InvalidKeyException: failed to unwrap key',
      'java.security.UnrecoverableKeyException: key is unusable\n\tat $_rsa.createRSAKeysIfNeeded(KeyCipherImplementationRSAOAEP.java:123)',
      'android.security.keystore.KeyPermanentlyInvalidatedException: key invalidated',
      'java.lang.IllegalArgumentException: bad base-64\n\tat android.util.Base64.decode(Base64.java:161)\n\tat $_cipher.<init>(StorageCipherImplementationGCM.java:48)',
      'java.lang.IllegalArgumentException: bad base-64\n\tat android.util.Base64.decode(Base64.java:161)\n\tat com.it_nomads.fluttersecurestorage.FlutterSecureStorage.decodeRawValue(FlutterSecureStorage.java:1364)',
      'java.lang.ArrayIndexOutOfBoundsException: length=0; index=12\n\tat $_cipher.decrypt(StorageCipherImplementationGCM.java:104)',
      'java.lang.Exception: No key found under alias: app.FlutterSecureStoragePluginKeyOAEP\n\tat $_rsa.getPrivateKey(KeyCipherImplementationRSAOAEP.java:85)',
      'java.lang.Exception: No certificate found under alias: app.FlutterSecureStoragePluginKeyOAEP\n\tat $_rsa.getPublicKey(KeyCipherImplementationRSAOAEP.java:101)',
      'java.lang.Exception: Not an instance of a PrivateKey\n\tat $_rsa.getPrivateKey(KeyCipherImplementationRSAOAEP.java:88)',
      'java.lang.Exception: Non-biometric migration failed\nCaused by: java.lang.Exception: No key found under alias: app.FlutterSecureStoragePluginKeyOAEP\n\tat $_rsa.getPrivateKey(KeyCipherImplementationRSAOAEP.java:85)',
    ];
    for (final details in unreadable) {
      expect(credentialsUnreadable(_androidError(details)), isTrue, reason: details);
    }
    for (final details in [
      'java.io.IOException: storage unavailable',
      'java.lang.SecurityException: permission denied',
      'java.security.NoSuchAlgorithmException: unavailable cipher',
      'java.security.InvalidKeyException: authentication required\nCaused by: android.security.keystore.UserNotAuthenticatedException: retry after unlock',
      'java.security.InvalidKeyException: not valid yet\nCaused by: android.security.keystore.KeyNotYetValidException: clock',
      'java.lang.Exception: User canceled authentication',
      'java.lang.IllegalArgumentException: bad base-64\n\tat unrelated.Decoder.read(Decoder.java:1)',
      'java.lang.ArrayIndexOutOfBoundsException: length=0\n\tat unrelated.Reader.read(Reader.java:1)',
      'java.lang.Exception: No key found under alias: unrelated',
    ]) {
      expect(credentialsUnreadable(_androidError(details)), isFalse, reason: details);
    }
    expect(credentialsUnreadable(PlatformException(code: 'secrets_key_missing')), isTrue);
    expect(credentialsUnreadable(PlatformException(code: 'secrets_io')), isFalse);
    expect(credentialsUnreadable(PlatformException(code: 'unrelated', details: unreadable.first)), isFalse);
  });

  test('Android detection is read-only and recovery clears only after confirmation', () async {
    final saved = {'saved': 'credential', 'other': 'kept until confirmation'};
    final calls = <MethodCall>[];
    var corrupt = true;
    var recoveryFails = false;
    messenger.setMockMethodCallHandler(_channel, (call) async {
      calls.add(call);
      final args = call.arguments as Map?;
      switch (call.method) {
        case 'readAll':
          if (corrupt) throw _androidError('javax.crypto.AEADBadTagException: tag mismatch');
          return Map<String, String>.of(saved);
        case 'recover':
          expect(args, {'confirmed': true});
          if (recoveryFails) throw PlatformException(code: 'secrets_io');
          saved.clear();
          corrupt = false;
          return null;
        case 'write':
          expect((args!['options'] as Map)['resetOnError'], 'false');
          saved[args['key'] as String] = args['value'] as String;
          return null;
        default:
          throw UnsupportedError(call.method);
      }
    });
    final container = ProviderContainer(overrides: [operatingSystemProvider.overrideWithValue('android')]);
    addTearDown(container.dispose);
    const store = AppSecureStorage.forPlatform('android');
    expect(await container.read(credentialsUnreadableProvider.future), isTrue);
    expect(calls.map((call) => call.method), ['readAll']);
    expect(saved.length, 2);
    await expectLater(store.recover(confirmed: false), throwsArgumentError);
    const injected = AppSecureStorage.forPlatform(
      'android',
      FlutterSecureStorage(aOptions: AndroidOptions(storageNamespace: 'custom')),
    );
    await expectLater(injected.recover(confirmed: true), throwsUnsupportedError);
    expect(calls.map((call) => call.method), ['readAll']);
    expect(saved.length, 2);
    await store.recover(confirmed: true);
    expect(saved, isEmpty);
    container.invalidate(credentialsUnreadableProvider);
    expect(await container.read(credentialsUnreadableProvider.future), isFalse);
    await store.write(key: 'new', value: 'saved after recovery');
    recoveryFails = true;
    await expectLater(
      store.recover(confirmed: true),
      throwsA(isA<PlatformException>().having((e) => e.code, 'code', 'secrets_io')),
    );
    expect(saved, {'new': 'saved after recovery'});
  });
}
