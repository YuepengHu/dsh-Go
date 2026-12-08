import 'dart:convert';

import 'package:dsh_app/companion/companion_roster.dart';
import 'package:dsh_app/companion/companion_state.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_platform_interface.dart';

class _IdentityPreferences extends InMemorySharedPreferencesStore {
  _IdentityPreferences() : super.empty();

  String? refuseOnce;
  final refusals = <String>[];

  @override
  Future<bool> setValue(String type, String key, Object value) {
    if (key == refuseOnce) {
      refusals.add(key);
      refuseOnce = null;
      return Future.value(false);
    }
    return super.setValue(type, key, value);
  }
}

void main() {
  const first = 'local:mapmaker', second = 'local:lighthouse';
  const firstName = 'Mapmaker', secondName = 'Lighthouse';
  const firstPersona = 'Chart the silver sails.', secondPersona = 'Read the bronze seal.';
  const sharedName = 'Navigator';
  for (final refused in [
    null,
    'companion_identity_v1:$first',
    'companion_name',
    'companion_persona_v1',
    'companion_identity_owner',
  ]) {
    for (final cold in [false, true]) {
      testWidgets('character settings survive a switch (refusal: $refused, cold retry: $cold)', (tester) async {
        final previous = SharedPreferencesStorePlatform.instance;
        final platform = _IdentityPreferences();
        SharedPreferences.resetStatic();
        SharedPreferencesStorePlatform.instance = platform;
        addTearDown(() {
          SharedPreferences.resetStatic();
          SharedPreferencesStorePlatform.instance = previous;
        });
        final initial = {
          'companion_identity_owner': first,
          'companion_name': firstName,
          'companion_persona_v1': jsonEncode({'custom': firstPersona, 'callMe': sharedName}),
          'companion_identity_v1:$second': jsonEncode({'name': secondName, 'custom': secondPersona}),
        };
        for (final entry in initial.entries) {
          await platform.setValue('String', 'flutter.${entry.key}', entry.value);
        }
        late WidgetRef ref;
        late ProviderContainer container;
        Future<void> open() async {
          container = ProviderContainer();
          await tester.runAsync(() async {
            await SharedPreferences.getInstance();
            container.read(companionNameProvider);
            await container.read(companionPersonaProvider.notifier).ready;
          });
          await tester.pumpWidget(
            UncontrolledProviderScope(
              container: container,
              child: Consumer(
                builder: (context, value, _) {
                  ref = value;
                  return const SizedBox.shrink();
                },
              ),
            ),
          );
        }

        Future<void> reopen() async {
          await tester.pumpWidget(const SizedBox.shrink());
          container.dispose();
          SharedPreferences.resetStatic();
          await open();
        }

        addTearDown(() => container.dispose());

        Future<bool> adopt(String key) async => (await tester.runAsync(() => companionAdoptIdentity(ref, key)))!;

        List<String?> settings() {
          final persona = ref.read(companionPersonaProvider);
          return [ref.read(companionNameProvider), persona.custom, persona.callMe];
        }

        await open();
        expect(settings(), [firstName, firstPersona, sharedName]);
        if (refused != null) platform.refuseOnce = 'flutter.$refused';
        final changed = await adopt(second);
        final beforeRetry = settings();
        if (cold) await reopen();
        await adopt(second);
        final secondAfterRetry = settings();
        await reopen();
        await adopt(second);
        final secondAfterReopen = settings();
        await adopt(first);
        final firstAfterReturn = settings();
        await reopen();
        await adopt(first);
        expect(
          {
            'refusals': platform.refusals,
            'reported change': changed,
            'before retry': beforeRetry,
            'second after retry': secondAfterRetry,
            'second after reopen': secondAfterReopen,
            'first after return': firstAfterReturn,
            'first after reopen': settings(),
          },
          {
            'refusals': [if (refused != null) 'flutter.$refused'],
            'reported change': refused == null,
            'before retry': refused == null
                ? [secondName, secondPersona, sharedName]
                : [firstName, firstPersona, sharedName],
            'second after retry': [secondName, secondPersona, sharedName],
            'second after reopen': [secondName, secondPersona, sharedName],
            'first after return': [firstName, firstPersona, sharedName],
            'first after reopen': [firstName, firstPersona, sharedName],
          },
        );
      });
    }
  }
}
