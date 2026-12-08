import 'dart:async';

import 'package:dsh_app/tavern/tavern_preview.dart';
import 'package:dsh_app/tavern/tavern_provider.dart';
import 'package:dsh_app/tavern/tavern_settings.dart';
import 'package:dsh_app/ui/chat/render/markdown_body.dart';
import 'package:dsh_app/ui/tavern/tavern_chat_page.dart';
import 'package:dsh_app/ui/tavern/tavern_search_page.dart';
import 'package:dsh_app/ui/theme/theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/haptics.dart';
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
  for (final (n, paged) in [(3, true), (30, false)]) {
    testWidgets('a search hit is gone to: line $n (${paged ? 'paged back to' : 'already loaded'})', (tester) async {
      final (tavern, chat) = await _story(tester);
      final target = find.byWidgetPredicate((w) => w is MarkdownBody && w.text.startsWith('第$n句话'));
      expect(target, findsNothing); // not built: paged back to, or off screen

      await _pickHit(tester, chat, n);
      final felt = recordHaptics(tester);
      await tester.tap(find.byKey(const ValueKey('tavern-chat-search-go')));
      // Less than the mark's moment: loaded, scrolled, still marked.
      for (var i = 0; i < 30; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
        await tester.pump(const Duration(milliseconds: 16));
      }
      await tester.pump(const Duration(milliseconds: 300)); // the scroll's own animation

      // Back on the chat, its branch selected, the line on screen and marked.
      expect(find.byType(TavernSearchPage), findsNothing);
      expect(tavern.selected, hasLength(1));
      expect(felt, ['HapticFeedbackType.selectionClick']);
      expect(target, findsOneWidget);
      final rect = tester.getRect(target);
      expect(rect.top, greaterThan(0));
      expect(rect.bottom, lessThan(844));
      // Not at the top of what is loaded: brought to about the middle.
      if (!paged) expect(rect.center.dy, inInclusiveRange(250, 600));
      expect(find.byWidgetPredicate((w) => w.runtimeType.toString() == '_JumpMark'), findsOneWidget);

      // The mark goes after a moment.
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      expect(find.byWidgetPredicate((w) => w.runtimeType.toString() == '_JumpMark'), findsNothing);
    });
  }

  for (final (n, delayedReady) in [(30, false), (3, true)]) {
    testWidgets('the canvas brings search hit $n into view, including a second visit', (tester) async {
      final previous = WebViewPlatform.instance;
      final platform = SearchCanvasPlatform();
      WebViewPlatform.instance = platform;
      addTearDown(() => WebViewPlatform.instance = previous ?? UnavailableSearchPlatform());
      final (tavern, chat) = await _story(tester, canvas: true);
      await _settle(tester);
      expect(find.byKey(const ValueKey('tavern-canvas')), findsOneWidget);
      final page = platform.controller;
      expect(page.document, isNotEmpty);

      Future<Map<String, dynamic>> replay({String? target, bool beforeDraw = false, List<Object?>? commands}) async =>
          (await tester.runAsync(() => page.replay(target: target, beforeDraw: beforeDraw, commands: commands)))!;

      Future<void> ready() async {
        final boot = await replay();
        expect(boot['ready'], isA<Map>());
        page.receive(boot['ready']);
        await _settle(tester);
      }

      Object? firstCompletion;
      if (!delayedReady) await ready();
      for (var visit = 0; visit < 2; visit++) {
        if (visit > 0) {
          page.operations.add(null); // The reader scrolled back to the newest reply.
          expect((await replay(target: tavern.selected.last.$1))['visible'], isFalse);
        }
        await _pickHit(tester, chat, n);
        await tester.tap(find.byKey(const ValueKey('tavern-chat-search-go')));
        await _settle(tester);
        expect(find.byType(TavernSearchPage), findsNothing);
        expect(tavern.selected, hasLength(visit + 1));
        if (delayedReady && visit == 0) await ready();
        final target = tavern.selected.last.$1;
        final result = await replay(target: target);
        expect(result['rows'], n == 3 ? 81 : 60);
        expect(result['visible'], isTrue, reason: 'Search chose $target, but its rectangle was $result');
        if (n == 30) expect((result['top'] as num) + 36, inInclusiveRange(250, 600));
        final jumps = result['jumps'] as List<dynamic>;
        expect(jumps, hasLength(visit + 1));
        expect(jumps.last['node'], target);
        if (n == 30 && visit == 0) {
          firstCompletion = jumps.single; // The first response has not arrived at the host.
        } else if (n == 30) {
          expect(jumps.first['request'], isNot(jumps.last['request']));
          page.receive(firstCompletion); // The second request is still outstanding.
          page.operations.clear();
          await ready(); // Same host document number, fresh JavaScript state.
          final resumed = await replay(target: target);
          expect(resumed['visible'], isTrue, reason: 'The old completion cannot consume the newer request');
          final completion = (resumed['jumps'] as List<dynamic>).single;
          expect(completion['request'], jumps.last['request']);
          page.receive(completion);

          // Obtain both real window render commands from this same chat. A
          // render already on its way may land just after the smaller window
          // first showed the requested row. No second jump is sent to rescue it.
          final small = [...page.operations];
          await _pickHit(tester, chat, 72);
          await tester.tap(find.byKey(const ValueKey('tavern-chat-search-go')));
          await _settle(tester);
          final nearTail = tavern.selected.last.$1;
          final centered = await replay(target: nearTail);
          expect(centered['y'], 3286);
          final recent = [...page.operations];

          await _pickHit(tester, chat, 3);
          await tester.tap(find.byKey(const ValueKey('tavern-chat-search-go')));
          await _settle(tester);
          final growing = page.operations
              .skip(recent.length)
              .whereType<String>()
              .where((cmd) => cmd.contains('dsh.render('));
          final after = await replay(target: target, commands: [...small, ...growing]);
          expect(after['rows'], 81);
          expect(after['visible'], isTrue, reason: 'The chosen row disappeared when the larger window landed');

          // Opening the viewport can clamp the reader back to exactly the
          // saved offset. The actual earlier scroll still belongs to the reader.
          const resize = {'viewport': 1034};
          const move = {'scroll': 3386};
          final held = await replay(target: nearTail, commands: [...recent, resize, ...growing]);
          expect(held['rows'], 81);
          expect(held['y'], 4703, reason: 'An untouched selection stays centered');
          final clamped = await replay(target: nearTail, commands: [...recent, move, resize]);
          expect(clamped['y'], 3286, reason: 'The viewport clamps 3386 back to the saved number');
          final reading = await replay(target: nearTail, commands: [...recent, move, resize, ...growing]);
          expect(reading['y'], 4798, reason: 'The reader is following the bottom after their own scroll');
          final expired = await replay(target: nearTail, commands: [...recent, {'wait': 1601}, move, resize, ...growing]);
          expect(expired['y'], 4798, reason: 'The old selection has also expired');
        } else {
          page.receive(jumps.last);
        }
        if (visit == 0) {
          final early = await replay(target: target, beforeDraw: true);
          expect(early['visible'], isTrue, reason: 'The row was added after the request');
        }
      }
    });
  }
}
