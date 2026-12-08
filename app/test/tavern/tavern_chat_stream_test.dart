import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dsh_app/l10n/l10n.dart';
import 'package:dsh_app/tavern/tavern_preview.dart';
import 'package:dsh_app/tavern/tavern_provider.dart';
import 'package:dsh_app/ui/bots/bot_chat_kit.dart';
import 'package:dsh_app/ui/tavern/tavern_chat_page.dart';
import 'package:dsh_app/ui/theme/app_icons.dart';
import 'package:dsh_app/ui/theme/theme.dart';
import 'package:dsh_tavern/dsh_tavern.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/test_fonts.dart';

/// The preview, a piece of the reply every 20 ms, counting the pieces.
class _Counted extends PreviewTavern {
  _Counted() : super(tick: const Duration(milliseconds: 20));

  int pieces = 0;

  @override
  Stream<TavernEvent> send(String chatId, String text) => super.send(chatId, text).map((event) {
    if (event is TavernTextDelta) pieces++;
    return event;
  });
}

class _MvuSetting implements TavernScriptBridge, TavernHelperGenerationControl {
  final ready = Completer<void>();
  var settings = 0;
  var helperStops = 0;
  late String chat;

  @override
  Future<TavernScriptContext> openContext(TavernScriptContextSpec spec) async {
    chat = spec.chatId!;
    return const TavernScriptContext(id: 'mvu', engineEpoch: 'preview', instanceId: 'canvas');
  }

  @override
  Future<TavernMvuInitialization> setMvuEnabled(String contextId, bool enabled) async {
    expect([contextId, enabled], ['mvu', true]);
    settings++;
    await ready.future;
    return TavernMvuInitialization(chatId: chat, enabled: enabled);
  }

  @override
  Stream<TavernHelperGenerationControlState> watchHelperGenerations() => const Stream.empty();

  @override
  Future<int> stopNonSilentHelperGenerations() async => ++helperStops;

  @override
  void attachHost(TavernScriptHost? host) {}

  @override
  Future<void> closeContext(String contextId) async {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _MvuChat extends _Counted {
  final setting = _MvuSetting();
  final sent = <String>[];
  var stops = 0;

  @override
  TavernScriptBridge get scripts => setting;

  @override
  Future<Uint8List> exportCard(String characterId, {TavernCardFormat format = TavernCardFormat.png}) async =>
      Uint8List.fromList(utf8.encode('{"data":{"extensions":{"dshgo":{"mvu":{"enabled":true}}}}}'));

  @override
  Stream<TavernEvent> send(String chatId, String text) {
    sent.add(text);
    return super.send(chatId, text);
  }

  @override
  void stop(String chatId) {
    stops++;
    super.stop(chatId);
  }
}

Finder _composerAction(WidgetTester tester, {required bool stop}) {
  final l10n = tester.element(find.byType(TextField)).l10n;
  final label = stop ? l10n.chatStopGenerating : l10n.commonSend;
  return find.byWidgetPredicate((w) => w is Semantics && w.properties.button == true && w.properties.label == label);
}

Future<void> _open(
  WidgetTester tester,
  PreviewTavern tavern, {
  Map<String, Object> prefs = const {},
  Size size = const Size(390, 844),
}) async {
  SharedPreferences.setMockInitialValues(prefs);
  final chat = (await tester.runAsync(() => tavern.createChat('sample-innkeeper')))!;
  tester.view.physicalSize = size * 2;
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
}

/// Sends a line and lets the whole reply arrive, a frame for each piece;
/// returns how many times a message row was rebuilt meanwhile.
Future<int> _sendCountingRows(WidgetTester tester) async {
  var rows = 0;
  debugOnRebuildDirtyWidget = (element, builtOnce) {
    if (element.widget.runtimeType.toString() == '_MessageRow') rows++;
  };
  addTearDown(() => debugOnRebuildDirtyWidget = null);
  await tester.enterText(find.byType(TextField), '外面怎么了？');
  await tester.pump();
  await tester.tap(find.byIcon(AppIcons.send));
  for (var i = 0; i < 150; i++) {
    await tester.pump(const Duration(milliseconds: 10));
  }
  await tester.pumpAndSettle();
  debugOnRebuildDirtyWidget = null;
  return rows;
}

void main() {
  for (final failSetting in [false, true]) {
    testWidgets('stopping an unsent turn restores the draft when MVU completes (failure: $failSetting)', (tester) async {
      final tavern = _MvuChat();
      await _open(tester, tavern);
      expect(tavern.setting.settings, 1);
      final input = find.byType(TextField);
      await tester.enterText(input, 'First question');
      await tester.pump();
      await tester.tap(_composerAction(tester, stop: false));
      await tester.pump();
      expect(tavern.sent, isEmpty);
      await tester.tap(_composerAction(tester, stop: true));
      await tester.pump();
      expect([tavern.stops, tavern.setting.helperStops], [1, 1]);
      expect(tester.widget<TextField>(input).controller!.text, 'First question');
      expect(_composerAction(tester, stop: false), findsOneWidget);

      if (failSetting) {
        tavern.setting.ready.completeError(StateError('Setting unavailable'));
      } else {
        tavern.setting.ready.complete();
      }
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 60));
      expect(tavern.sent, isEmpty);
      expect((await tavern.path(tavern.setting.chat)).where((m) => m.role == TavernRole.user), isEmpty);
    });
  }

  testWidgets('a second send may wait for the same setting; stopping an active turn keeps its partial', (tester) async {
    final tavern = _MvuChat();
    await _open(tester, tavern);
    expect(tavern.setting.settings, 1);
    final input = find.byType(TextField);
    await tester.enterText(input, 'Do not send this');
    await tester.pump();
    await tester.tap(_composerAction(tester, stop: false));
    await tester.pump();
    await tester.tap(_composerAction(tester, stop: true));
    await tester.pump();
    expect(tester.widget<TextField>(input).controller!.text, 'Do not send this');
    expect([tavern.stops, tavern.setting.helperStops], [1, 1]);

    await tester.enterText(input, 'Second question');
    await tester.pump();
    await tester.tap(_composerAction(tester, stop: false));
    await tester.pump();
    expect(tavern.sent, isEmpty);
    tavern.setting.ready.complete();
    await tester.pump();
    for (var i = 0; i < 10 && tavern.pieces < 2; i++) {
      await tester.pump(const Duration(milliseconds: 25));
    }
    expect(tavern.sent, ['Second question']);
    expect(tavern.setting.settings, 1);
    expect(tavern.pieces, greaterThanOrEqualTo(2));
    await tester.tap(_composerAction(tester, stop: true));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect([tavern.stops, tavern.setting.helperStops], [2, 2]);
    expect(tester.widget<TextField>(input).controller!.text, isEmpty);
    final path = await tavern.path(tavern.setting.chat);
    expect(path.where((m) => m.role == TavernRole.user).map((m) => m.text), ['Second question']);
    expect(path.last.text, isNotEmpty);
    final partial = path.last.text;
    await tester.pump(const Duration(milliseconds: 150));
    expect((await tavern.path(tavern.setting.chat)).last.text, partial);
  });

  testWidgets('stopping with double Escape preserves newer text in the composer', (tester) async {
    final tavern = _MvuChat();
    await _open(tester, tavern);
    final input = find.byType(TextField);
    await tester.enterText(input, 'Pending question');
    await tester.pump();
    await tester.tap(_composerAction(tester, stop: false));
    await tester.pump();
    expect(_composerAction(tester, stop: true), findsOneWidget);

    await tester.enterText(input, 'An unsent new draft');
    await tester.pump();
    expect(_composerAction(tester, stop: true), findsNothing);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump(const Duration(milliseconds: 50));
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect([tavern.stops, tavern.setting.helperStops], [1, 1]);
    expect(tester.widget<TextField>(input).controller!.text, 'An unsent new draft');
    tavern.setting.ready.complete();
    await tester.pump();
    expect(tavern.sent, isEmpty);
  });

  testWidgets('a reply that grows past the top shades the header, though nothing was scrolled', (tester) async {
    // Short enough that the reply outgrows it; the list stays at its newest end.
    await _open(tester, _Counted(), size: const Size(390, 420));
    double shade() => tester.widget<BotChatHeader>(find.byType(BotChatHeader)).scrolledUnder!.value;
    expect(shade(), 0);

    await _sendCountingRows(tester);
    expect(find.textContaining('地下室'), findsOneWidget);
    expect(shade(), greaterThan(0));

    // Scrolled back to the oldest message, and pulled past it: still shaded.
    await tester.drag(find.byKey(const ValueKey('tavern-transcript')), const Offset(0, 3000));
    await tester.pumpAndSettle();
    expect(shade(), 1);
  });

  testWidgets('a piece of the reply rebuilds the reply, not the messages above it', (tester) async {
    final tavern = _Counted();
    await _open(tester, tavern);
    final rows = await _sendCountingRows(tester);

    expect(find.textContaining('地下室'), findsOneWidget); // the whole reply arrived
    expect(tavern.pieces, greaterThan(10));
    // The rows rebuild when the turn starts, settles and ends, not once per
    // piece (two rows on screen, a rebuild each piece, would be twice the pieces).
    expect(rows, lessThan(tavern.pieces));
  });

  testWidgets('in 视觉小说 the page being written still follows the reply', (tester) async {
    final tavern = _Counted();
    await _open(tester, tavern, prefs: {'tavern.layout': 'visualNovel'});
    await tester.enterText(find.byType(TextField), '外面怎么了？');
    await tester.pump();
    await tester.tap(find.byIcon(AppIcons.send));
    // Part way: the reply's first page is there, still being written.
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }
    expect(find.textContaining('这个问题', findRichText: true), findsWidgets);
    for (var i = 0; i < 150; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }
    await tester.pumpAndSettle();
    expect(find.textContaining('地下室', findRichText: true), findsWidgets);
  });
}
