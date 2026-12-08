import 'dart:async';

import 'package:dsh_app/speech/read_aloud.dart';
import 'package:dsh_app/tavern/tavern_preview.dart';
import 'package:dsh_app/tavern/tavern_provider.dart';
import 'package:dsh_app/ui/tavern/tavern_chat_page.dart';
import 'package:dsh_app/ui/theme/app_icons.dart';
import 'package:dsh_app/ui/theme/theme.dart';
import 'package:dsh_tavern/dsh_tavern.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/test_fonts.dart';

class _Speech extends ReadAloudController {
  @override
  ReadAloudState build() => const ReadAloudState();

  void playing(String? id) {
    state = id == null
        ? const ReadAloudState()
        : ReadAloudState(id: id, phase: ReadAloudPhase.playing);
  }

  @override
  void stopWhere(bool Function(String id) reading) {
    final id = state.id;
    if (id != null && reading(id)) playing(null);
  }
}

class _Display extends PreviewTavern {
  final gate = Completer<void>();
  final called = <String?>[];
  bool hold = false;

  @override
  Future<TavernDisplayResult> displayText(
    String chatId, {
    String? nodeId,
    String? text,
    TavernRole? role,
    String? speaker,
    num? depth,
    bool reasoning = false,
  }) async {
    if (hold) {
      called.add(nodeId);
      await gate.future;
    }
    return super.displayText(
      chatId,
      nodeId: nodeId,
      text: text,
      role: role,
      speaker: speaker,
      depth: depth,
      reasoning: reasoning,
    );
  }
}

enum _Choice {
  stop('stopping the current tavern line skips its display pass'),
  finishBeforeTap('a displayed stop action does not restart a line that finished'),
  changeBeforeTap('a displayed stop action leaves a different playing line alone'),
  begin('starting an idle tavern line still requests its current display text'),
  dismiss('dismissing the tavern read-aloud menu keeps the current line playing');

  const _Choice(this.description);
  final String description;
}

void main() {
  for (final choice in _Choice.values) {
    testWidgets(choice.description, (tester) async {
      SharedPreferences.setMockInitialValues({'tavern.layout': 'bubble'});
      final tavern = _Display();
      final chat = (await tester.runAsync(() => tavern.createChat('sample-innkeeper')))!;
      final message = (await tester.runAsync(() => tavern.path(chat)))!.first;
      final readId = 'tavern:${message.nodeId}';
      const otherId = 'tavern:a-different-physical-message';
      final container = ProviderContainer(overrides: [
        tavernProvider.overrideWith((ref) => tavern),
        readAloudProvider.overrideWith(_Speech.new),
      ]);
      final speech = container.read(readAloudProvider.notifier) as _Speech;
      if (choice != _Choice.begin) speech.playing(readId);
      tester.view.physicalSize = const Size(390, 844) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      try {
        await tester.pumpWidget(UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: withTestFonts(buildLightTheme()),
            locale: const Locale('zh', 'CN'),
            supportedLocales: const [Locale('zh', 'CN'), Locale('en')],
            localizationsDelegates: GlobalMaterialLocalizations.delegates,
            home: TavernChatPage(chatId: chat),
          ),
        ));
        await tester.pumpAndSettle();
        final messageText = find.textContaining('冷雨', findRichText: true).last;
        await tester.longPress(messageText);
        await tester.pumpAndSettle();
        final row = find.byKey(const ValueKey('tavern-menu-readAloud'));
        final wasReading = choice != _Choice.begin;
        expect(
          find.descendant(of: row, matching: find.byIcon(wasReading ? AppIcons.stop : AppIcons.readAloud)),
          findsOneWidget,
        );
        if (choice == _Choice.finishBeforeTap) speech.playing(null);
        if (choice == _Choice.changeBeforeTap) speech.playing(otherId);
        await tester.pump();
        tavern.hold = true;
        if (choice == _Choice.dismiss) {
          await tester.binding.handlePopRoute();
        } else {
          await tester.tap(row);
        }
        await tester.pumpAndSettle();
        expect(tavern.gate.isCompleted, isFalse);
        expect(tavern.called, choice == _Choice.begin ? [message.nodeId] : isEmpty);
        final expected = switch (choice) {
          _Choice.changeBeforeTap => otherId,
          _Choice.dismiss => readId,
          _ => null,
        };
        expect(container.read(readAloudProvider).id, expected);
      } finally {
        // Dispose before settling the first-read control: it checks the display
        // boundary without contacting a speech backend.
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
        tavern.gate.complete();
        await tester.pump();
        container.dispose();
      }
    });
  }
}
