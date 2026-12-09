import 'package:dsh_app/tavern/tavern_settings.dart';
import 'package:dsh_app/ui/plugins/islands/island_platform.dart';
import 'package:dsh_app/ui/tavern/tavern_island.dart';
import 'package:dsh_app/ui/tavern/tavern_reading.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
// ignore: depend_on_referenced_packages
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../chat/support/harness.dart';
import '../web/support/fake_webview.dart';

class _Settings extends TavernSettingsController {
  @override
  TavernSettings build() => const TavernSettings(loaded: true, islandNoScripts: true);
}

class _UnavailableWebViewPlatform extends WebViewPlatform {}

void main() {
  for (final pending in [false, true]) {
    testWidgets('changing the reading size updates an island ${pending ? 'during load' : 'in place'}', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final previousWeb = WebViewPlatform.instance;
      final previousGuard = IslandPlatform.instance;
      final platform = FakeWebViewPlatform();
      WebViewPlatform.instance = platform;
      IslandPlatform.instance = FakeIslandPlatform();
      addTearDown(() {
        WebViewPlatform.instance = previousWeb ?? _UnavailableWebViewPlatform();
        IslandPlatform.instance = previousGuard;
      });

      final settings = _Settings();
      await tester.pumpWidget(testApp(
        const TavernReading(child: TavernHtmlIsland(html: '<p>Story</p><input value="draft">')),
        overrides: [tavernSettingsProvider.overrideWith(() => settings)],
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      final controller = platform.controller;
      void ready() {
        controller.delegate!.onPageFinished!('about:blank');
        controller.post('TavernIsland', '{"type":"height","page":1,"height":48}');
      }

      if (!pending) ready();
      await settings.setTextSize(18);
      await tester.pump();
      if (pending) {
        expect(controller.scripts.where((script) => script.contains('18.0px')), isEmpty);
        ready();
      }
      await tester.pump();
      expect(
        controller.scripts,
        contains(
          predicate<String>((script) => script.startsWith('if(window.dshIslandPage===1)') && script.contains('18.0px')),
        ),
      );

      await settings.setTextSize(14);
      await tester.pump();
      expect(controller.scripts.last, startsWith('if(window.dshIslandPage===1)'));
      expect(controller.scripts.last, contains('14.0px'));
      expect(platform.controllers, [controller]);
      expect(controller.calls.where((call) => call == 'loadHtmlString'), hasLength(1));
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(milliseconds: 100));
    });
  }
}
