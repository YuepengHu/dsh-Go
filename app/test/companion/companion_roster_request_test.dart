import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/companion/companion_keeper.dart';
import 'package:dsh_app/companion/companion_memory.dart';
import 'package:dsh_app/companion/companion_pack.dart';
import 'package:dsh_app/companion/companion_state.dart';
import 'package:dsh_app/companion/companion_roster.dart';
import 'package:dsh_app/l10n/gen/app_localizations.dart';
import 'package:dsh_app/state/connection_state.dart';
import 'package:dsh_app/state/settings_state.dart';
import 'package:dsh_app/ui/companion/companion_room_panel.dart';
import 'package:dsh_app/ui/companion/companion_page.dart';
import 'package:dsh_app/ui/companion/companion_persona_page.dart';
import 'package:dsh_app/ui/companion/companion_stage.dart';
import 'package:dsh_app/ui/theme/app_icons.dart';
import 'package:dsh_app/ui/theme/app_theme.dart';
import 'package:dsh_client/dsh_client.dart' show CompanionMemoryScopeStore;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_platform_interface.dart';

import '../workshop/support.dart';
import 'companion_test_settle.dart';
import 'phone_keeper_fake.dart';

class _Settings extends SettingsController {
  @override
  AppSettings build() => const AppSettings(loaded: true, apiKey: 'test');
}

class _Preferences extends InMemorySharedPreferencesStore {
  _Preferences() : super.empty();

  String? denyOwner;
  int denied = 0;
  String? refusedBackup;
  int editedWrites = 0;
  String? acceptedOwner;

  @override
  Future<bool> setValue(String type, String key, Object value) {
    if (value.toString().contains('Silver Harbor')) editedWrites++;
    if (key == refusedBackup) return Future.value(false);
    if (key == 'flutter.companion_identity_owner' && value == denyOwner) {
      denied++;
      return Future.value(false);
    }
    if (key == 'flutter.companion_identity_owner') acceptedOwner = value as String;
    return super.setValue(type, key, value);
  }
}

Future<void> _until(WidgetTester tester, bool Function() ready) async {
  final watch = Stopwatch()..start();
  while (!ready()) {
    if (watch.elapsed > const Duration(seconds: 20)) fail('The expected room event did not arrive');
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump(const Duration(milliseconds: 30));
  }
}

void main() {
  testWidgets('ordinary questions use the selected role after a successful or refused settings switch', (tester) async {
    tester.view.physicalSize = const Size(1080, 3200);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final observed = <({bool refused, String? role, String system})>[];
    final edits = <List<Object?>>[];
    for (final refuse in [false, true]) {
      final previous = SharedPreferencesStorePlatform.instance;
      final platform = _Preferences();
      SharedPreferences.resetStatic();
      SharedPreferencesStorePlatform.instance = platform;
      addTearDown(() {
        SharedPreferences.resetStatic();
        SharedPreferencesStorePlatform.instance = previous;
      });
      final root = Directory.systemTemp.createTempSync('roster-first-chat-');
      addTearDown(() => root.deleteSync(recursive: true));
      final store = CompanionPackStore(root, expectedRuntime: workshopRuntimeDigest());
      Future<String> install(String name) async {
        final file = workshopZip(root, {...workshopRuntime(), ...workshopCharacter(name: name)});
        await settleMixed(tester, store.install(file.path));
        return (await settleMixed<String?>(tester, store.characterKey()))!;
      }

      final second = await install('Harbor');
      final first = await install('Mapmaker');
      const incomingText = 'Which chart should we read?';
      const firstPersona = 'Count the amber lamps.';
      const secondPersona = 'Read the silver sails.';
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool('companion_touch_hint_done', true);
      await prefs.setBool('companion_home_hint_done', true);
      await prefs.setString('companion_identity_owner', first);
      await prefs.setString('companion_name', 'Amber');
      await prefs.setString('companion_persona_v1', jsonEncode({'custom': firstPersona, 'callMe': 'Navigator'}));
      await prefs.setString('companion_identity_v1:$second', jsonEncode({'name': 'Silver', 'custom': secondPersona}));
      if (refuse) platform.denyOwner = second;

      final systems = <String>[];
      final client = MockClient.streaming((request, bytes) async {
        final body = jsonDecode(await bytes.bytesToString()) as Map;
        if (jsonEncode(body['messages']).contains(incomingText)) systems.add(body['system'] as String);
        const frames =
            'event: message_start\ndata: {"type":"message_start","message":{"role":"assistant","content":[]}}\n\n'
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n'
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"The harbor is bright."}}\n\n'
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n'
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}\n\n'
            'event: message_stop\ndata: {"type":"message_stop"}\n\n';
        return http.StreamedResponse(Stream.value(utf8.encode(frames)), 200);
      });
      CompanionStageEvents? stage;
      late WidgetRef roomRef;
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            activeConnectionProvider.overrideWithValue(const AsyncData<HostConnection?>(null)),
            companionPhoneKeeperProvider.overrideWithValue((_) => FakePhoneKeeper()),
            settingsProvider.overrideWith(_Settings.new),
            companionLightClientProvider.overrideWithValue(() => client),
          ],
          child: MaterialApp(
            theme: buildDarkTheme(),
            localizationsDelegates: L10n.localizationsDelegates,
            supportedLocales: L10n.supportedLocales,
            locale: const Locale('zh'),
            home: Consumer(
              builder: (_, ref, _) {
                roomRef = ref;
                return CompanionPage(
                  storeOverride: store,
                  stageBuilder: (controller, events) {
                    stage = events;
                    return const SizedBox.expand();
                  },
                );
              },
            ),
          ),
        ),
      );
      await _until(tester, () => stage != null);
      stage!.onReady();
      final container = ProviderScope.containerOf(tester.element(find.byType(CompanionPage)));
      final owner = await settleMixed(tester, container.read(companionMemoryOwnerProvider(root.absolute.path).future));
      await tester.pump(const Duration(seconds: 8));
      await tester.tap(find.byIcon(AppIcons.more));
      final harbor = find.byWidgetPredicate((w) => w is CompanionRosterRow && w.name == 'Harbor' && !w.active);
      await _until(tester, () => harbor.evaluate().isNotEmpty);
      await tester.ensureVisible(harbor);
      await tester.pumpAndSettle();
      stage = null;
      await tester.tap(harbor);
      await _until(tester, () => stage != null && (refuse ? platform.denied > 0 : platform.acceptedOwner == second));
      stage!.onReady();
      expect((await settleMixed(tester, store.characterIdentity())).key, second);
      await tester.pump(const Duration(seconds: 8));
      await tester.enterText(find.byType(TextField), incomingText);
      await tester.pump();
      await tester.tap(find.byIcon(AppIcons.send).last);
      await _until(tester, () => systems.isNotEmpty);
      final source = owner.store.messages().singleWhere((row) => row['text'] == incomingText && row['role'] == 'user');
      final role = owner.store.companionCharacter(source['character_id']! as String)?['source_key'] as String?;
      expect(role, second);
      observed.add((refused: refuse, role: role, system: systems.single));
      await _until(
        tester,
        () => owner.store.messages().any((row) => row['role'] == 'assistant' && row['text'] == 'The harbor is bright.'),
      );
      await tester.tap(find.byIcon(AppIcons.more));
      final settings = find.text('她的设定');
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 450));
      await _until(tester, () => settings.evaluate().isNotEmpty);
      await tester.ensureVisible(settings);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 450));
      await tester.tap(settings);
      await _until(tester, () => find.byType(CompanionPersonaPage).evaluate().isNotEmpty);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 450));
      final fields = find.byType(TextField);
      final initialName = tester.widget<TextField>(fields.at(0)).controller!.text;
      if (refuse) platform.refusedBackup = 'flutter.companion_identity_v1:$second';
      await tester.enterText(fields.at(0), 'Silver Harbor');
      await tester.enterText(fields.at(2), 'Remember the white lighthouse.');
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 450));
      await _until(tester, () => platform.editedWrites > 0);
      await tester.pump();
      final feedback = find.text('没保存上，再试一次吧').evaluate().isNotEmpty;
      final retainedDraft = tester.widget<TextField>(fields.at(2)).controller!.text;
      if (refuse && feedback) {
        await tester.binding.handlePopRoute();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 450));
        expect(find.byType(CompanionPersonaPage), findsOneWidget);
        expect(tester.widget<TextField>(fields.at(2)).controller!.text, retainedDraft);
      }
      platform.refusedBackup = null;
      await tester.binding.handlePopRoute();
      await _until(tester, () => find.byType(CompanionPersonaPage).evaluate().isEmpty);
      platform.denyOwner = null;
      Future<List<String?>> switchTo(String key) async {
        await settleMixed(tester, store.activate(key));
        await settleMixed(tester, companionAdoptIdentity(roomRef, key));
        final persona = container.read(companionPersonaProvider);
        return [container.read(companionNameProvider), persona.custom, persona.callMe];
      }

      edits.add([initialName, feedback, retainedDraft, ...await switchTo(first), ...await switchTo(second)]);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 20));
    }
    for (var index = 0; index < edits.length; index++) {
      expect(edits[index], [
        'Silver',
        index == 1,
        'Remember the white lighthouse.',
        'Amber',
        'Count the amber lamps.',
        'Navigator',
        'Silver Harbor',
        'Remember the white lighthouse.',
        'Navigator',
      ], reason: 'refused: ${index == 1}');
    }
    for (final row in observed) {
      expect(row.system, contains('Read the silver sails.'), reason: 'refused: ${row.refused}');
      expect(row.system, contains('Silver'));
      expect(row.system, contains('Navigator'));
      expect(row.system, isNot(contains('Count the amber lamps.')));
      expect(row.system, isNot(contains('Amber')));
    }
  });
}
