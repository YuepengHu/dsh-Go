// ignore_for_file: depend_on_referenced_packages
import 'dart:async';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_canvas.dart';
import 'package:dsh_app/tavern/tavern_preview.dart';
import 'package:dsh_app/tavern/tavern_provider.dart';
import 'package:dsh_app/tavern/tavern_settings.dart';
import 'package:dsh_app/ui/tavern/tavern_chat_page.dart';
import 'package:dsh_app/ui/tavern/tavern_search_page.dart';
import 'package:dsh_app/ui/theme/theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/test_fonts.dart';
import 'support/search_canvas_platform.dart';

/// The preview, its selectSibling calls noted.
class _Noting extends PreviewTavern {
  _Noting() : super(tick: Duration.zero);

  final selected = <(String, int?)>[];

  @override
  Future<void> selectSibling(String chatId, String nodeId, [int? index]) {
    selected.add((nodeId, index));
    return super.selectSibling(chatId, nodeId, index);
  }
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 30; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
    await tester.pump(const Duration(milliseconds: 100));
  }
  await tester.pumpAndSettle();
}

Future<(_Noting, String)> _story(WidgetTester tester, {bool canvas = false}) async {
  SharedPreferences.setMockInitialValues({
    if (canvas) TavernSettingsController.canvasKey: true,
    if (canvas) TavernSettingsController.islandNoScriptsKey: true,
  });
  final tavern = _Noting();
  final chat = (await tester.runAsync(() => tavern.createChat('sample-innkeeper')))!;
  // 80 lines of yours: more than the first page of 60 the chat reads.
  await tester.runAsync(() async {
    for (var i = 1; i <= 80; i++) {
      await tavern.sendOnly(chat, '第$i句话，这是一段足够长的话，好让每一行都占些地方。');
    }
  });
  tester.view.physicalSize = const Size(390, 844) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [tavernProvider.overrideWith((ref) => tavern)],
      child: MaterialApp(
        theme: withTestFonts(buildLightTheme()),
        locale: const Locale('zh', 'CN'),
        supportedLocales: const [Locale('zh', 'CN'), Locale('en')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: TavernChatPage(chatId: chat),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return (tavern, chat);
}

Future<void> _pickHit(WidgetTester tester, String chat, int n) async {
  unawaited(Navigator.of(tester.element(find.byType(TavernChatPage))).push(TavernSearchPage.route(chat)));
  await tester.pumpAndSettle();
  await tester.enterText(find.byType(TextField), '第$n句话，');
  await tester.pump(const Duration(milliseconds: 300));
  await _settle(tester);
  final hit = find.byWidgetPredicate(
    (w) => w is InkWell && (w.key as ValueKey<String>?)?.value.startsWith('tavern-chat-search-hit-') == true,
  );
  expect(hit, findsOneWidget);
  await tester.tap(hit);
  await tester.pumpAndSettle();
}


void main() {
  test('the generated canvas locates and releases selected physical rows (under Node)', () async {
    final dir = Directory.systemTemp.createTempSync('canvas-search-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final file = File('${dir.path}/page.html')..writeAsStringSync(tavernCanvasDocument(
      text: const Color(0xff112233),
      accent: const Color(0xff445566),
      muted: const Color(0xff778899),
      quote: const Color(0xffaa5500),
      emphasis: const Color(0xff556677),
      userTint: const Color(0x22445566),
      fontSize: 15,
      lineHeight: 1.6,
      nonce: 'search-test',
    ));
    final result = await Process.run(
      'node',
      ['--test', 'test/tavern/support/canvas_search_jump_edits.mjs'],
      environment: {'DSH_SEARCH_DOCUMENT': file.path},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  });

  testWidgets('the canvas repeats a same-node search without accepting the old completion', (tester) async {
    final previous = WebViewPlatform.instance;
    final platform = SearchCanvasPlatform();
    WebViewPlatform.instance = platform;
    addTearDown(() => WebViewPlatform.instance = previous ?? UnavailableSearchPlatform());
    final (tavern, chat) = await _story(tester, canvas: true);
    await _settle(tester);
    expect(find.byKey(const ValueKey('tavern-canvas')), findsOneWidget);
    final page = platform.controller;
    Future<Map<String, dynamic>> replay({String? target}) async =>
        (await tester.runAsync(() => page.replay(target: target)))!;
    final boot = await replay();
    expect(boot['ready'], isA<Map>());
    page.receive(boot['ready']);
    await _settle(tester);

    await _pickHit(tester, chat, 30);
    await tester.tap(find.byKey(const ValueKey('tavern-chat-search-go')));
    await _settle(tester);
    expect(find.byType(TavernSearchPage), findsNothing);
    final target = tavern.selected.single.$1;
    final first = await replay(target: target);
    expect(first['visible'], isTrue, reason: '$first');
    final oldCompletion = (first['jumps'] as List<dynamic>).single;

    page.operations.add(null);
    expect((await replay(target: target))['visible'], isFalse);
    await _pickHit(tester, chat, 30);
    await tester.tap(find.byKey(const ValueKey('tavern-chat-search-go')));
    await _settle(tester);
    expect(tavern.selected, hasLength(2));
    expect(tavern.selected.last.$1, target);
    final second = await replay(target: target);
    expect(second['visible'], isTrue);
    final completions = second['jumps'] as List<dynamic>;
    expect(completions, hasLength(2));
    expect(completions.first['request'], isNot(completions.last['request']));
    page.receive(oldCompletion);
    page.receive({...(completions.last as Map<String, dynamic>), 'page': (boot['ready']['page'] as int) + 1});

    // A fresh ready in the same host document still owes the second request.
    page.operations.clear();
    page.receive(boot['ready']);
    await _settle(tester);
    final resumed = await replay(target: target);
    expect(resumed['visible'], isTrue, reason: '$resumed');
    final completion = (resumed['jumps'] as List<dynamic>).single;
    expect(completion['request'], completions.last['request']);
    page.receive(completion);
    page.operations.clear();
    page.receive(boot['ready']);
    await _settle(tester);
    expect((await replay(target: target))['jumps'], isEmpty);
  });

  testWidgets('canvas search waits for the current expanded window render acknowledgement', (tester) async {
    final previous = WebViewPlatform.instance;
    final platform = SearchCanvasPlatform();
    WebViewPlatform.instance = platform;
    addTearDown(() => WebViewPlatform.instance = previous ?? UnavailableSearchPlatform());
    final (tavern, chat) = await _story(tester, canvas: true);
    await _settle(tester);
    final page = platform.controller;
    Future<Map<String, dynamic>> replay({String? target}) async =>
        (await tester.runAsync(() => page.replay(target: target)))!;
    page.receive((await replay())['ready']);
    await _settle(tester);
    final before = page.operations.length;

    page.holdNextDraw = true;
    await _pickHit(tester, chat, 3);
    await tester.tap(find.byKey(const ValueKey('tavern-chat-search-go')));
    await _settle(tester);
    expect(find.byType(TavernSearchPage), findsNothing);
    final target = tavern.selected.single.$1;
    expect(page.pendingDraw, isNotNull);
    expect(page.operations.skip(before).whereType<String>().where((s) => s.contains('dsh.showMessage(')), isEmpty);

    page.pendingDraw!.complete(true);
    await _settle(tester);
    final result = await replay(target: target);
    expect(result['rows'], 81);
    expect(result['visible'], isTrue, reason: '$result');
    final completion = (result['jumps'] as List<dynamic>).single;
    expect(completion['node'], target);
    page.receive(completion);
  });
}
