import 'package:dsh_app/tavern/tavern_preview.dart';
import 'package:dsh_app/tavern/tavern_provider.dart';
import 'package:dsh_app/tavern/tavern_settings.dart';
import 'package:dsh_app/ui/plugins/islands/island_platform.dart';
import 'package:dsh_app/ui/tavern/tavern_canvas_view.dart';
import 'package:dsh_app/ui/tavern/tavern_island.dart';
import 'package:dsh_app/ui/tavern/tavern_reading.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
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
  for (final canvas in [false, true]) {
    testWidgets('the reading theme keeps the open ${canvas ? 'canvas' : 'island'} document', (tester) async {
      final previousWeb = WebViewPlatform.instance;
      final previousGuard = IslandPlatform.instance;
      final platform = FakeWebViewPlatform();
      final guard = FakeIslandPlatform();
      WebViewPlatform.instance = platform;
      IslandPlatform.instance = guard;
      addTearDown(() {
        WebViewPlatform.instance = previousWeb ?? _UnavailableWebViewPlatform();
        IslandPlatform.instance = previousGuard;
      });
      final brightness = ValueNotifier(Brightness.light);
      final streaming = ValueNotifier<(String, String)?>(null);
      await tester.pumpWidget(testApp(
        ValueListenableBuilder<Brightness>(
          valueListenable: brightness,
          child: canvas
              ? TavernCanvasView(entries: const [], streaming: streaming, onMenu: (_) {})
              : const TavernHtmlIsland(html: '<details><summary>Story</summary>Open</details>'),
          builder: (context, mode, child) => Theme(data: testTheme(mode), child: TavernReading(child: child!)),
        ),
        overrides: [
          tavernSettingsProvider.overrideWith(_Settings.new),
          tavernProvider.overrideWithValue(PreviewTavern()),
        ],
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      final controller = platform.controller;
      if (canvas) {
        controller.post('DshTavern', '{"type":"ready","page":1}');
      } else {
        controller.delegate!.onPageFinished!('about:blank');
        controller.post('TavernIsland', '{"type":"height","page":1,"height":48}');
      }
      await tester.pump();
      for (final mode in [Brightness.dark, Brightness.light]) {
        brightness.value = mode;
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 100));
        expect(platform.controllers, [controller]);
        expect(guard.destroyed, isEmpty);
        expect(guard.darkCalls.last, (controller.webViewIdentifier, mode == Brightness.dark));
        expect(controller.calls.where((call) => call == 'loadHtmlString'), hasLength(1));
      }
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(milliseconds: 100));
      brightness.dispose();
      streaming.dispose();
    });
  }
}
