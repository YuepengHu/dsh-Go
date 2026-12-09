import 'dart:async';

import 'package:dsh_app/tavern/tavern_jump.dart';
import 'package:dsh_app/tavern/tavern_preview.dart';
import 'package:dsh_app/tavern/tavern_provider.dart';
import 'package:dsh_app/ui/chat/render/markdown_body.dart';
import 'package:dsh_app/ui/tavern/tavern_chat_page.dart';
import 'package:dsh_app/ui/tavern/tavern_search_page.dart';
import 'package:dsh_app/ui/theme/theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show RenderSliverList;
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/haptics.dart';
import '../support/test_fonts.dart';

/// Records a materialized row's sizing pass without assuming how many Widgets the parent constructed.
class _CountLine extends SingleChildLayoutDelegate {
  _CountLine(this.height, this.note);

  final double height;

  final VoidCallback note;

  @override
  Size getSize(BoxConstraints constraints) {
    note();
    return constraints.constrain(Size(400, height));
  }

  @override
  bool shouldRelayout(_CountLine oldDelegate) => height != oldDelegate.height;
}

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

void main() {
  for (final (tallCount, tallHeight, shortHeight, target) in [
    (0, 100.0, 100.0, 16),
    (6, 800.0, 48.0, 16),
    (4, 4000.0, 48.0, 28),
  ]) {
    testWidgets('locating nearby row $target after $tallCount tall rows measures only its neighbourhood', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(400, 640);
      addTearDown(tester.view.reset);
      final controller = ScrollController();
      addTearDown(controller.dispose);
      final laidOut = <int>{};
      await tester.pumpWidget(Directionality(
        textDirection: TextDirection.ltr,
        child: ListView(
          controller: controller,
          reverse: true,
          padding: EdgeInsets.zero,
          children: [
            for (var i = 0; i < 600; i++)
              CustomSingleChildLayout(
                key: ValueKey(i),
                delegate: _CountLine(i < tallCount ? tallHeight : shortHeight, () => laidOut.add(i)),
              ),
          ],
        ),
      ));
      final list = tester.renderObject<RenderSliverList>(find.byType(SliverList));
      final bounds = TavernJumpBounds();
      expect(find.byKey(ValueKey(target)), findsNothing);
      laidOut.clear();
      for (var i = 0; i < TavernJumpBounds.probeLimit; i++) {
        final offset = bounds.nextOffset(controller.position, list, target, probe: i);
        if (offset == null) break;
        controller.jumpTo(offset);
        await tester.pump();
        // One adjacent viewport beyond this target is ample room to materialise it.
        expect(laidOut.where((index) => index >= target + 10), isEmpty);
      }
      // The search locates a built row, including the viewport cache. The
      // production caller then reveals its GlobalKey with these same options.
      final materialized = find.byKey(ValueKey(target), skipOffstage: false);
      expect(materialized, findsOneWidget);
      final beforeReveal = controller.offset;
      final reveal = Scrollable.ensureVisible(
        tester.element(materialized),
        alignment: 0.5,
        duration: const Duration(milliseconds: 280),
      );
      await tester.pumpAndSettle();
      await reveal;
      expect(find.byKey(ValueKey(target)), findsOneWidget);
      final targetStart = tallCount * tallHeight + (target - tallCount) * shortHeight;
      final centeredOffset = targetStart - (640 - shortHeight) / 2;
      expect(controller.offset, greaterThan(beforeReveal));
      expect(controller.offset, closeTo(centeredOffset, 0.1));
      final rect = tester.getRect(materialized);
      expect(rect.top, closeTo((640 - shortHeight) / 2, 0.1));
      expect(rect.bottom, closeTo((640 + shortHeight) / 2, 0.1));
    });
  }

  test('jump bounds narrow until a measured target crosses an old edge', () {
    final bounds = TavernJumpBounds();
    expect(bounds.towardNewer(3300, 0), 0);
    expect(bounds.towardOlder(1900, 6200), 3300);
    expect(bounds.towardNewer(2800, 0), 1900);
    expect(bounds.towardOlder(2100, 6200), 2800);
    // At the old edge the observed direction now leads beyond it.
    expect(bounds.towardOlder(2800, 6200), 6200);
    expect(bounds.towardNewer(2800, 0), 0);
  });

  for (final grows in [true, false]) {
    testWidgets('a measured row ${grows ? 'growing' : 'shrinking'} can move a target across a remembered offset', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(400, 640);
      addTearDown(tester.view.reset);
      final controller = ScrollController();
      addTearDown(controller.dispose);
      final heights = List<double>.filled(grows ? 81 : 51, 84);
      final changing = grows ? 28 : 11;
      final target = grows ? 34 : 20;
      final offset = grows ? 3346.0 : 2046.0;
      heights[changing] = grows ? 100 : 1400;
      late StateSetter resize;
      await tester.pumpWidget(Directionality(
        textDirection: TextDirection.ltr,
        child: StatefulBuilder(builder: (context, setState) {
          resize = setState;
          return ListView(
            controller: controller,
            reverse: true,
            padding: EdgeInsets.zero,
            children: [
              for (final (i, h) in heights.indexed) SizedBox(key: ValueKey(i), height: h),
            ],
          );
        }),
      ));
      Future<void> go(double pixels) async {
        controller.jumpTo(pixels);
        await tester.pump();
      }

      final list = tester.renderObject<RenderSliverList>(find.byType(SliverList));
      final bounds = TavernJumpBounds();
      await go(offset);
      if (grows) {
        expect(target, lessThan(list.indexOf(list.firstChild!)));
        bounds.towardNewer(controller.offset, controller.position.minScrollExtent);
        // The row that will enlarge is laid out again on our way toward the target.
        await go(1929);
      } else {
        expect(target, greaterThan(list.indexOf(list.lastChild!)));
        bounds.towardOlder(controller.offset, controller.position.maxScrollExtent);
      }
      expect(find.byKey(ValueKey(changing)), findsOneWidget);
      resize(() => heights[changing] = grows ? 1600 : 84);
      await tester.pump();
      await go(offset);
      expect(find.byKey(ValueKey(target)), findsNothing);
      final p = controller.position;
      if (grows) {
        expect(target, greaterThan(list.indexOf(list.lastChild!)));
        final edge = bounds.towardOlder(p.pixels, p.maxScrollExtent);
        expect(edge, greaterThan(p.pixels));
        await go((p.pixels + p.viewportDimension).clamp(p.pixels, edge));
      } else {
        expect(target, lessThan(list.indexOf(list.firstChild!)));
        final edge = bounds.towardNewer(p.pixels, p.minScrollExtent);
        expect(edge, lessThan(p.pixels));
        await go((p.pixels - p.viewportDimension).clamp(edge, p.pixels));
      }
      expect(find.byKey(ValueKey(target)), findsOneWidget);
    });
  }

  for (final (n, paged) in [(3, true), (30, false), (72, false)]) {
    testWidgets('a search hit is gone to: line $n (${paged ? 'paged back to' : 'already loaded'})', (tester) async {
      SharedPreferences.setMockInitialValues({});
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
      final target = find.byWidgetPredicate((w) => w is MarkdownBody && w.text.startsWith('第$n句话'));
      ScrollPosition? readBack;
      double? beforeJump;
      if (n == 72) {
        // Read older, fully loaded messages before searching for a newer line.
        final scrollable = find.descendant(
          of: find.byKey(const ValueKey('tavern-transcript')),
          matching: find.byType(Scrollable),
        );
        final older = find.byWidgetPredicate((w) => w is MarkdownBody && w.text.startsWith('第24句话'));
        await tester.scrollUntilVisible(older, 300, scrollable: scrollable);
        unawaited(Scrollable.ensureVisible(tester.element(older), alignment: 0.5));
        await tester.pumpAndSettle();
        readBack = tester.state<ScrollableState>(scrollable).position;
        beforeJump = readBack.pixels;
        expect(beforeJump, greaterThan(readBack.viewportDimension * 2));
      }
      expect(target, findsNothing); // not built: paged back to, or off screen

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
      final felt = recordHaptics(tester);
      await tester.tap(find.byKey(const ValueKey('tavern-chat-search-go')));
      // Less than the mark's moment: loaded, scrolled, still marked.
      for (var i = 0; i < (n == 72 ? 70 : 30); i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
        await tester.pump(const Duration(milliseconds: 16));
      }
      await tester.pump(const Duration(milliseconds: 300)); // the scroll's own animation

      // Back on the chat, its branch selected, the line on screen and marked.
      expect(find.byType(TavernSearchPage), findsNothing);
      expect(tavern.selected, hasLength(1));
      expect(felt, ['HapticFeedbackType.selectionClick']);
      if (n == 72) {
        final path = (await tester.runAsync(() => tavern.path(chat)))!;
        expect(tavern.selected.single.$1, path.singleWhere((m) => m.text.startsWith('第72句话')).nodeId);
        expect(readBack!.pixels, lessThan(beforeJump!));
      }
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
}
