import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/l10n/l10n.dart';
import 'package:dsh_app/tavern/tavern_island_story.dart';
import 'package:dsh_app/tavern/tavern_islands.dart';
import 'package:dsh_app/tavern/tavern_provider.dart';
import 'package:dsh_app/tavern/tavern_settings.dart';
import 'package:dsh_app/ui/tavern/tavern_canvas_view.dart';
import 'package:dsh_app/ui/tavern/tavern_island.dart';
import 'package:dsh_tavern/dsh_tavern.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show ScrollCacheExtent;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

const _html = '<script>getChatMessages(getCurrentMessageId());</script>';
const _text = 'The current message is ready.';

TavernIslandStory _story({bool current = false}) => TavernIslandStory(
  floors: {
    'opening': (floor: 0, data: const {}),
    if (current)
      'reply': (
        floor: 2,
        data: const {
          'stat_data': {'count': 7},
        },
      ),
  },
  chat: const {},
  last: (floor: current ? 2 : 0, data: const {}),
);

TavernMessage _physical({String name = 'Speaker', TavernRole role = TavernRole.character, bool hidden = false}) =>
    TavernMessage(nodeId: 'reply', text: _text, speaker: name, role: role, hidden: hidden, at: DateTime.utc(2026));

Future<void> _mount(
  WidgetTester tester,
  Stream<TavernIslandStory> Function() stories, {
  String html = _html,
  bool noScripts = false,
  _Settings? settings,
  ValueNotifier<TavernMessage>? physical,
}) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        tavernSettingsProvider.overrideWith(() => settings ?? _Settings(noScripts)),
        tavernLibrarySourceProvider.overrideWith((ref, path) async => '/* $path */'),
        tavernPersonaSelectionProvider('chat').overrideWith(
          (ref) async => const PersonaSelection(
            persona: null,
            source: PersonaSelectionSource.none,
            boundPersonaId: null,
            defaultPersonaId: null,
          ),
        ),
        tavernIslandStoryProvider('chat').overrideWith((ref) => stories()),
      ],
      child: MaterialApp(
        home: Scaffold(
          body: ValueListenableBuilder<TavernMessage>(
            valueListenable: physical ?? AlwaysStoppedAnimation(_physical()),
            builder: (context, message, child) => TavernIslandMessage(chatId: 'chat', message: message, child: child!),
            child: TavernHtmlIsland(html: html),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Map<String, Object?> _loadedStory(String html) {
  final match = RegExp(r'var dshStory=([^\n]*);').firstMatch(html)!;
  return jsonDecode(match[1]!) as Map<String, Object?>;
}

void main() {
  late _WebViewPlatform platform;
  setUp(() {
    final previous = WebViewPlatform.instance;
    platform = _WebViewPlatform();
    WebViewPlatform.instance = platform;
    // The platform interface forbids restoring null. Keep an unavailable
    // implementation in that case, rather than a working fake for later tests.
    addTearDown(() => WebViewPlatform.instance = previous ?? _UnavailableWebViewPlatform());
  });

  testWidgets('a loaded island keeps its words when only variables change', (tester) async {
    final feed = _StoryFeed();
    final dir = Directory.systemTemp.createTempSync('dsh-island-words-');
    final file = File('${dir.path}/page.json');
    const probe = 'test/tavern/support/island_story_words_test.mjs';
    Future<String> runNode(List<String> args, Map<String, Object?> fixture) async {
      final output = await tester.runAsync(() async {
        await file.writeAsString(jsonEncode(fixture));
        return Process.run('node', args, environment: {'DSH_ISLAND_WORDS': file.path});
      });
      expect(output?.exitCode, 0, reason: '${output?.stdout}\n${output?.stderr}');
      return (output!.stdout as String).trim();
    }

    final first = 'Opening🪷' * 1024, own = 'Reply字' * 1024, last = 'Ending.' * 1024;
    TavernIslandStory story(int turn, String tail, {int floor = 1}) => TavernIslandStory(
      floors: {'reply': (floor: floor, data: const {})},
      words: {
        0: (name: 'One', role: 'assistant', hidden: false, message: first, data: const {}),
        2: (name: 'Three', role: 'assistant', hidden: false, message: tail, data: const {}),
      },
      chat: {'turn': turn},
      last: (floor: 2, data: const {}),
    );
    try {
      feed.controller.add(story(0, last));
      final physical = ValueNotifier(TavernMessage(
        nodeId: 'reply', text: own, speaker: 'Speaker', role: TavernRole.character, at: DateTime.utc(2026),
      ));
      addTearDown(physical.dispose);
      await _mount(tester, () => feed.controller.stream, physical: physical);
      final controller = platform.controllers.single;
      Future<String> height(String html) => runNode([probe, '--height'], {'document': html});
      void deliver(String report) => controller.post(report);
      final firstHeight = await height(controller.documents.single);
      deliver(firstHeight);
      for (final (turn, tail) in [(1, last), (2, 'edited'), (3, last)]) {
        feed.controller.add(story(turn, tail));
        await tester.pumpAndSettle();
      }
      expect(controller.documents, hasLength(1));
      final updates = controller.scripts.where((s) => s.contains('dshStoryUpdate(')).toList();
      expect(updates, hasLength(3));
      for (final update in updates) {
        expect(utf8.encode(update).length, lessThan(2000));
      }
      await runNode(['--test', probe], {'document': controller.documents.single, 'updates': updates});

      // A floor changes number. The old document may report after the new load
      // starts and before its first height; only the new report can flush turn 5.
      feed.controller.add(story(4, last, floor: 0));
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(2));
      feed.controller.add(story(5, last, floor: 0));
      await tester.pumpAndSettle();
      deliver(firstHeight);
      deliver('48');
      Iterable<String> sent() => controller.scripts.where((s) => s.contains('dshStoryUpdate('));
      expect(sent(), hasLength(3));
      deliver(await height(controller.documents.last));
      expect(sent(), hasLength(4));
      expect(sent().last, contains('"turn":5'));
    } finally {
      await _unmount(tester, [feed]);
      dir.deleteSync(recursive: true);
    }
  });

  for (final alreadyReady in [true, false]) {
    testWidgets('retry refreshes the retained story with page ready: $alreadyReady', (tester) async {
      final first = _StoryFeed();
      final next = _StoryFeed();
      try {
        final own = _story(current: true);
        TavernIslandStory withChat(int count) =>
            TavernIslandStory(floors: own.floors, last: own.last, chat: {'count': count});
        var reads = 0;
        first.controller.add(withChat(7));
        await _mount(tester, () => ++reads == 1 ? first.controller.stream : next.controller.stream);
        final controller = platform.controllers.single;
        final updates = controller.scripts.where((js) => js.contains('dshStoryUpdate('));
        expect(_loadedStory(controller.documents.single)['chat'], {'count': 7});
        if (alreadyReady) controller.height(48);
        await tester.pumpAndSettle();

        first.controller.addError(StateError('Temporary story read failure'));
        await tester.pump();
        await tester.pump();
        expect(find.textContaining('Temporary story read failure'), findsOneWidget);
        expect(updates, isEmpty);
        await tester.tap(find.text(appL10n.commonRetry));
        await tester.pump();
        expect(reads, 2);
        next.controller.add(withChat(9));
        await tester.pump();
        await tester.pumpAndSettle();
        expect(find.textContaining('Temporary story read failure'), findsNothing);
        expect(platform.controllers.single, same(controller));
        expect(controller.documents, hasLength(1));
        if (!alreadyReady) {
          expect(updates, isEmpty);
          controller.height(48);
          await tester.pumpAndSettle();
        }
        expect(updates.single, contains('"chat":{"count":9}'));
      } finally {
        await _unmount(tester, [first, next]);
      }
    });
  }

  testWidgets('late height from an earlier island cannot consume a recovered story', (tester) async {
    final first = _StoryFeed();
    final next = _StoryFeed();
    final physical = ValueNotifier(_physical());
    final held = Completer<void>();
    try {
      final own = _story(current: true);
      TavernIslandStory withChat(int count) =>
          TavernIslandStory(floors: own.floors, last: own.last, chat: {'count': count});
      var reads = 0;
      first.controller.add(withChat(7));
      await _mount(tester, () => ++reads == 1 ? first.controller.stream : next.controller.stream, physical: physical);
      final controller = platform.controllers.single;
      final old = controller.documents.single;
      final recovered = controller.scripts.where(
        (js) => js.contains('dshStoryUpdate(') && js.contains('"chat":{"count":9}'),
      );
      controller.height(48);
      controller.holdSetup = held;
      physical.value = TavernMessage(
        nodeId: 'reply', text: 'Corrected narration outside the same HTML block.',
        speaker: 'Speaker', role: TavernRole.character, at: DateTime.utc(2026),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpAndSettle();
      expect(controller.holdSetup, isNull);
      expect(controller.documents, [old]);
      controller.height(72);
      controller.post('72'); // A card can also report a bare size.

      first.controller.addError(StateError('Temporary story read failure'));
      await tester.pump();
      await tester.pump();
      await tester.tap(find.text(appL10n.commonRetry));
      await tester.pump();
      expect(reads, 2);
      next.controller.add(withChat(9));
      await tester.pump();
      await tester.pumpAndSettle();
      expect(controller.documents, [old]);
      expect(recovered, isEmpty, reason: 'The old document is still installed.');

      held.complete();
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(2));
      expect(_loadedStory(controller.documents.last)['chat'], {'count': 7});
      controller.height(48, page: 2);
      await tester.pumpAndSettle();
      expect(recovered, hasLength(1));
      expect(platform.controllers.single, same(controller));
    } finally {
      if (!held.isCompleted) held.complete();
      await _unmount(tester, [first, next]);
      physical.dispose();
    }
  });

  testWidgets('equal-length edits and metadata reload; a repeated story still reaches the page', (tester) async {
    final feed = _StoryFeed();
    final prefix = List.filled(44400, 'x').join();
    TavernMessage message(String suffix) => TavernMessage(
      nodeId: 'reply',
      text: '$prefix$suffix',
      speaker: 'Speaker',
      role: TavernRole.character,
      at: DateTime.utc(2026),
    );
    final physical = ValueNotifier(message('A'));
    TavernIslandStory story(String character) => TavernIslandStory(
      floors: const {'reply': (floor: 2, data: <String, Object?>{})},
      chat: const {},
      last: (floor: 2, data: const {}),
      characterName: character,
    );
    Future<void> settle() async {
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpAndSettle();
    }

    try {
      feed.controller.add(story('First'));
      await _mount(tester, () => feed.controller.stream, physical: physical);
      final controller = platform.controllers.single;
      expect(_loadedStory(controller.documents.single)['message'], '${prefix}A');

      physical.value = message('B');
      await settle();
      expect(controller.documents, hasLength(2));
      expect(_loadedStory(controller.documents.last)['message'], '${prefix}B');

      feed.controller.add(story('Second'));
      await settle();
      expect(controller.documents, hasLength(3));
      expect(_loadedStory(controller.documents.last)['name2'], 'Second');

      final generation = RegExp(r'window\.dshIslandPage=(\d+)').firstMatch(controller.documents.last);
      controller.post(generation == null
          ? '48'
          : jsonEncode({'type': 'height', 'page': int.parse(generation[1]!), 'height': 48}));
      final updates = controller.commands.where((js) => js.contains('dshStoryUpdate('));
      final before = updates.length;
      feed.controller.add(story('Second'));
      await settle();
      expect(controller.documents, hasLength(3));
      expect(updates.length, before + 1);
      expect(updates.last, contains('"name2":"Second"'));
    } finally {
      await _unmount(tester, [feed]);
      physical.dispose();
    }
  });

  testWidgets('a delayed platform setup cannot reload the previous island mode', (tester) async {
    final first = Completer<void>();
    final settings = _Settings(false);
    platform.firstSetup = first;
    try {
      await _mount(tester, () => const Stream.empty(), html: '<p>同一张卡</p>', settings: settings);
      final controller = platform.controllers.single;
      expect(controller.documents, isEmpty);
      settings.enableLowPower();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(1));
      expect(controller.documents.single, contains('function dshCalm'));
      first.complete();
      await tester.pump();
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(1));
      expect(platform.controllers, hasLength(1));
    } finally {
      if (!first.isCompleted) first.complete();
      await _unmount(tester, []);
    }
  });

  testWidgets('a retained navigation delegate can still color the currently loaded island', (tester) async {
    final settings = _Settings(false);
    try {
      await _mount(tester, () => const Stream.empty(), html: '<p>同一张卡</p>', settings: settings);
      final controller = platform.controllers.single;
      final retained = controller.delegate!;
      controller.keepDelegate = true;
      settings.enableLowPower();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(2));
      expect(controller.delegate, same(retained));
      retained.finished!('about:blank');
      await tester.pump();
      expect(controller.scripts.last, contains('s.setProperty('));
    } finally {
      await _unmount(tester, []);
    }
  });

  testWidgets('only the replacement document may request its pending story on the same controller', (tester) async {
    final feed = _StoryFeed();
    final settings = _Settings(false);
    final initial = _story(current: true);
    try {
      feed.controller.add(initial);
      await _mount(tester, () => feed.controller.stream, settings: settings);
      final controller = platform.controllers.single;
      int page(String html) => int.parse(RegExp(r'window\.dshIslandPage=(\d+)').firstMatch(html)![1]!);
      final old = page(controller.documents.single);
      final retained = controller.delegate!;
      controller.keepDelegate = true;
      settings.enableLowPower();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(2));
      final current = page(controller.documents.last);
      expect(current, isNot(old));
      expect(_loadedStory(controller.documents.last)['latest'], isEmpty);

      feed.controller.add(TavernIslandStory(
        floors: initial.floors,
        chat: initial.chat,
        last: (floor: 2, data: const {'n': 9}),
      ));
      await tester.pump();
      await tester.pumpAndSettle();
      Iterable<String> updates() => controller.scripts.where((s) => s.contains('dshStoryUpdate('));
      expect(updates(), isEmpty);
      final animation = find.descendant(of: find.byType(TavernHtmlIsland), matching: find.byType(AnimatedSize));
      double height() => (tester.widget<AnimatedSize>(animation).child! as SizedBox).height!;
      final before = height();
      void report(int id, int h) => controller.post(jsonEncode({'type': 'height', 'page': id, 'height': h}));

      report(old, 390);
      controller.post('390');
      retained.finished!('about:blank');
      await tester.pumpAndSettle();
      expect(height(), before);
      expect(updates(), isEmpty);
      report(current, 0);
      await tester.pumpAndSettle();
      expect(height(), TavernHtmlIsland.minHeight);
      expect(updates().single, contains('window.dshIslandPage===$current'));
      expect(updates().single, contains('"latest":{"n":9}'));
      report(old, 390);
      report(current, 0);
      await tester.pumpAndSettle();
      expect(height(), TavernHtmlIsland.minHeight);
      expect(updates(), hasLength(1));
      expect(controller.documents, hasLength(2));
    } finally {
      await _unmount(tester, [feed]);
    }
  });

  test('disabled or unsettled canvas reads no assets and mixed bundles reuse each source', () async {
    final paths = <String>[];
    final settings = _Settings(true, loaded: false);
    final container = ProviderContainer(overrides: [
      tavernSettingsProvider.overrideWith(() => settings),
      tavernLibrarySourceProvider.overrideWith((ref, path) async {
        paths.add(path);
        return path;
      }),
    ]);
    addTearDown(container.dispose);
    final subscription = container.listen(tavernCanvasAssetsProvider, (_, _) {});
    addTearDown(subscription.close);
    expect(subscription.read(), isNull);
    settings.replace(const TavernSettings(islandNoScripts: true, loaded: true));
    expect(subscription.read(), isNull);
    expect(paths, isEmpty);

    final basic = await container.read(tavernLibrariesProvider((zod: false, yaml: false)).future);
    final withYaml = await container.read(tavernLibrariesProvider((zod: false, yaml: true)).future);
    final withZod = await container.read(tavernLibrariesProvider((zod: true, yaml: false)).future);
    expect(basic, ['assets/tavern/jquery-3.7.1.min.js', 'assets/tavern/lodash-4.17.21.min.js']);
    expect(withYaml, [...basic, 'assets/tavern/yaml-2.9.1.min.js']);
    expect(withZod, [...basic, 'assets/tavern/zod-4.6.7.min.js']);
    expect(paths, [...basic, withYaml.last, withZod.last]);

    settings.replace(const TavernSettings(loaded: true));
    subscription.read();
    await container.read(tavernCanvasLibrariesProvider.future);
    await container.read(tavernSPresetRuntimeProvider.future);
    expect(subscription.read(), [...withZod, withYaml.last, 'packages/dsh_tavern/assets/spreset_page_runtime.js']);
    expect(paths, [...basic, withYaml.last, withZod.last, 'packages/dsh_tavern/assets/spreset_page_runtime.js']);
  });

  testWidgets('enabling scripts waits for assets even when the queue runs before the next frame', (tester) async {
    final gate = Completer<void>();
    final settings = _Settings(true);
    const html = '<script>window.cardRuns = 1;</script>';
    try {
      await tester.pumpWidget(ProviderScope(
        overrides: [
          tavernSettingsProvider.overrideWith(() => settings),
          tavernLibrarySourceProvider.overrideWith((ref, path) async {
            await gate.future;
            return '/* $path */';
          }),
        ],
        child: const MaterialApp(home: TavernHtmlIsland(html: html)),
      ));
      await tester.pumpAndSettle();
      final controller = platform.controllers.single;
      expect(controller.documents.single, contains('script-src-attr'));
      await tester.pump(const Duration(milliseconds: 100)); // Drain the initial queue beat.
      settings.replace(const TavernSettings(loaded: true));
      await tester.pump(Duration.zero); // Elapse timers before drawing the invalidated widget.
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(1));
      gate.complete();
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(2));
      expect(controller.documents.last, isNot(contains('script-src-attr')));
      expect(controller.documents.last, contains('jquery-3.7.1.min.js'));
      expect(controller.documents.last, contains('lodash-4.17.21.min.js'));
    } finally {
      if (!gate.isCompleted) gate.complete();
      await _unmount(tester, []);
    }
  });

  testWidgets('same state swaps equal-size YAML and zod bundles before loading new HTML', (tester) async {
    final page = ValueNotifier('<script>YAML.parse("{}")</script>');
    addTearDown(page.dispose);
    try {
      await tester.pumpWidget(ProviderScope(
        overrides: [
          tavernSettingsProvider.overrideWith(() => _Settings(false)),
          tavernLibrarySourceProvider.overrideWith((ref, path) async => '/* $path */'),
        ],
        child: MaterialApp(home: ValueListenableBuilder<String>(
          valueListenable: page,
          builder: (context, html, _) => TavernHtmlIsland(html: html),
        )),
      ));
      await tester.pumpAndSettle();
      final controller = platform.controllers.single;
      expect(controller.documents.single, contains('yaml-2.9.1.min.js'));
      expect(controller.documents.single, isNot(contains('zod-4.6.7.min.js')));
      expect(controller.documents.single.indexOf('yaml-2.9.1.min.js'), lessThan(controller.documents.single.indexOf(page.value)));
      page.value = '<script>z.object({})</script>';
      await tester.pumpAndSettle();
      expect(platform.controllers.single, same(controller));
      expect(controller.documents, hasLength(2));
      expect(controller.documents.last, contains('zod-4.6.7.min.js'));
      expect(controller.documents.last, isNot(contains('yaml-2.9.1.min.js')));
      expect(controller.documents.last.indexOf('zod-4.6.7.min.js'), lessThan(controller.documents.last.indexOf(page.value)));
      page.value = '<script type="application/json">{"v":1}</script>';
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(3));
      expect(controller.documents.last, isNot(contains('jquery-3.7.1.min.js')));
      expect(controller.documents.last, contains(page.value));
    } finally {
      await _unmount(tester, []);
    }
  });

  testWidgets('an old ready story does not load a page before its own floor arrives', (tester) async {
    final stories = _StoryFeed();
    try {
      stories.controller.add(_story());
      await _mount(tester, () => stories.controller.stream);
      expect(find.text(appL10n.tavernIslandStoryWaiting), findsOneWidget);
      expect(platform.controllers, isEmpty);
      await tester.pump(const Duration(milliseconds: 300));
      expect(platform.controllers, isEmpty, reason: 'An older AsyncData is not this message being ready.');

      stories.controller.add(_story(current: true));
      await tester.pumpAndSettle();
      final controller = platform.controllers.single;
      expect(controller.documents, hasLength(1));
      expect(controller.baseUrls, [tavernFrameBaseUrl]);
      final read = _loadedStory(controller.documents.single);
      expect(read['messageId'], 2);
      expect(read['message'], _text);
      expect(read['data'], {
        'stat_data': {'count': 7},
      });
      expect((read['floors'] as Map<String, Object?>)['2'], containsPair('message', _text));
      expect(find.text(appL10n.tavernIslandStoryWaiting), findsNothing);
    } finally {
      await _unmount(tester, [stories]);
    }
  });

  testWidgets('the same story follows the visible message when only its metadata changes', (tester) async {
    final stories = _StoryFeed();
    final physical = ValueNotifier(_physical());
    try {
      stories.controller.add(_story(current: true));
      await _mount(tester, () => stories.controller.stream, physical: physical);
      final page = platform.controllers.single;
      final initial = _loadedStory(page.documents.single);
      expect(initial['role'], 'assistant');
      page.reportHeight();
      physical.value = _physical(hidden: true);
      await tester.pumpAndSettle();
      expect(page.documents, hasLength(1));
      final update = page.commands.singleWhere((command) => command.contains('dshStoryUpdate'));
      expect(update, contains('"is_hidden":true'));
      physical.value = _physical(name: 'Narrator', role: TavernRole.narrator, hidden: true);
      await tester.pumpAndSettle();
      final read = _loadedStory(page.documents.last);
      expect(page.documents, hasLength(2));
      expect(read['role'], 'system');
      expect(read['name'], 'Narrator');
      expect((read['floors'] as Map)['2'], containsPair('is_hidden', true));
    } finally {
      await _unmount(tester, [stories]);
      physical.dispose();
    }
  });

  testWidgets('a late setup or height from a previous message cannot overwrite the current island', (tester) async {
    final stories = _StoryFeed();
    final physical = ValueNotifier(_physical(name: 'A'));
    final hold = Completer<void>();
    try {
      stories.controller.add(_story(current: true));
      await _mount(tester, () => stories.controller.stream, physical: physical);
      final page = platform.controllers.single;
      page.reportHeight();
      page.holdSetup = hold;
      physical.value = _physical(name: 'B');
      await tester.pumpAndSettle();
      expect(page.holdSetup, isNull);
      physical.value = _physical(name: 'A');
      await tester.pumpAndSettle();
      expect(page.documents.map((doc) => _loadedStory(doc)['name']), ['A', 'A']);
      physical.value = _physical(name: 'A', hidden: true);
      await tester.pumpAndSettle();
      page.reportHeight(1);
      expect(page.commands.where((c) => c.contains('dshStoryUpdate')), isEmpty);
      hold.complete();
      await tester.pumpAndSettle();
      expect(page.documents, hasLength(2));
      page.reportHeight(3);
      expect(page.commands.where((c) => c.contains('dshStoryUpdate')).single, contains('"is_hidden":true'));
    } finally {
      if (!hold.isCompleted) hold.complete();
      await _unmount(tester, [stories]);
      physical.dispose();
    }
  });

  testWidgets('story failure stays visible and retry reads the same chat before loading', (tester) async {
    final first = _StoryFeed();
    final next = _StoryFeed();
    try {
      var reads = 0;
      final old = _story();
      first.controller.add(old);
      await _mount(tester, () => ++reads == 1 ? first.controller.stream : next.controller.stream);
      final container = ProviderScope.containerOf(tester.element(find.byType(TavernHtmlIsland)));
      expect(find.text(appL10n.tavernIslandStoryWaiting), findsOneWidget);
      first.controller.addError(StateError('Synthetic story read failure'));
      // An idle pump delivers the asynchronous stream event after its frame
      // check. Assert the provider transition, then draw the frame it scheduled.
      await tester.pump();
      final failed = container.read(tavernIslandStoryProvider('chat'));
      expect(failed.hasError, isTrue);
      expect(
        failed.error,
        isA<StateError>().having((error) => error.message, 'message', 'Synthetic story read failure'),
      );
      expect(failed.value, same(old), reason: 'A stream error retains its previous AsyncData.');
      await tester.pump();
      expect(find.textContaining('Synthetic story read failure'), findsOneWidget);
      expect(platform.controllers, isEmpty);
      await tester.tap(find.text(appL10n.commonRetry));
      await tester.pump();
      expect(reads, 2);
      expect(platform.controllers, isEmpty);
      next.controller.add(_story(current: true));
      await tester.pumpAndSettle();
      expect(platform.controllers.single.documents, hasLength(1));
      expect(_loadedStory(platform.controllers.single.documents.single)['messageId'], 2);
      expect(find.textContaining('Synthetic story read failure'), findsNothing);
    } finally {
      await _unmount(tester, [first, next]);
    }
  });

  testWidgets('new data for the same floor reaches the ready page without loading another document', (tester) async {
    final feed = _StoryFeed();
    try {
      feed.controller.add(_story(current: true));
      await _mount(tester, () => feed.controller.stream);
      final controller = platform.controllers.single;
      final newer = TavernIslandStory(
        floors: {
          'reply': (floor: 2, data: const {'n': 9}),
        },
        chat: const {},
        last: (floor: 2, data: const {}),
      );
      // An MVU update can arrive while the first document is opening.
      feed.controller.add(newer);
      await tester.pump();
      await tester.pumpAndSettle();
      final updates = controller.scripts.where((js) => js.contains('dshStoryUpdate('));
      expect(updates, isEmpty);
      controller.height(0); // An empty card can wait for its first data before drawing.
      await tester.pumpAndSettle();
      expect(controller.documents, hasLength(1));
      expect(updates.single, contains('"data":{"n":9}'));
    } finally {
      await _unmount(tester, [feed]);
    }
  });

  testWidgets('cached rows materialize near the reversed viewport and retain their height when released', (tester) async {
    final scroll = ScrollController();
    try {
      await tester.pumpWidget(ProviderScope(
        overrides: [tavernSettingsProvider.overrideWith(() => _Settings(true))],
        child: MaterialApp(home: Align(
          alignment: Alignment.topLeft,
          child: SizedBox(
            width: 320, height: 240,
            child: TavernIslandViewport(child: ListView(
              controller: scroll,
              reverse: true,
              scrollCacheExtent: const ScrollCacheExtent.pixels(5000),
              children: [
                for (var i = 0; i < 20; i++)
                  TavernIslandMessage(
                    chatId: 'viewport',
                    message: TavernMessage(nodeId: 'node-$i', text: '', speaker: '', role: TavernRole.character, at: DateTime.utc(2026)),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 26),
                      child: TavernHtmlIsland(key: ValueKey('slot-$i'), html: '<p>floor-$i</p>'),
                    ),
                  ),
              ],
            )),
          ),
        )),
      ));
      Future<void> drain() async {
        for (var n = 0; n < 14; n++) {
          await tester.pump(const Duration(milliseconds: 64));
        }
      }
      await drain();
      final mounted = find.byType(_NativeSurface, skipOffstage: false);
      expect(platform.controllers.length, inInclusiveRange(3, 5));
      expect(mounted.evaluate().length, platform.controllers.length);
      final first = platform.controllers.singleWhere((c) => c.documents.single.contains('<p>floor-0</p>'));
      first.height(420); // One island now occupies the whole viewport without a scroll.
      await drain();
      expect(tester.getSize(find.byKey(const ValueKey('slot-0'))).height, 420);
      expect(mounted.evaluate().length, lessThanOrEqualTo(3));
      scroll.jumpTo(1250);
      await drain();
      final slot = find.byKey(const ValueKey('slot-0'), skipOffstage: false);
      expect(tester.getSize(slot).height, 420);
      expect(find.descendant(of: slot, matching: mounted, skipOffstage: false), findsNothing);
      expect(mounted.evaluate().length, lessThanOrEqualTo(6));
      scroll.jumpTo(0);
      await drain();
      expect(platform.controllers.where((c) => c.documents.single.contains('<p>floor-0</p>')), hasLength(2));
      expect(tester.getSize(slot).height, 420);
    } finally {
      await _unmount(tester, []);
      scroll.dispose();
    }
  });

  testWidgets('ordinary HTML and the no-scripts choice do not wait for a story', (tester) async {
    for (final noScripts in [false, true]) {
      try {
        var reads = 0;
        await _mount(
          tester,
          () {
            reads++;
            return const Stream.empty();
          },
          html: noScripts ? _html : '<p>Plain page</p>',
          noScripts: noScripts,
        );
        expect(reads, 0);
        expect(platform.controllers.last.documents, hasLength(1));
        expect(platform.controllers.last.documents.single, isNot(contains('var dshStory=')));
      } finally {
        await _unmount(tester, []);
      }
    }
  });
}

Future<void> _unmount(WidgetTester tester, List<_StoryFeed> feeds) async {
  await tester.pumpWidget(const SizedBox());
  // Retain the existing cleanup drain for the island queue's scheduled tick.
  await tester.pump(const Duration(milliseconds: 100));
  for (final feed in feeds) {
    await feed.close();
  }
}

class _StoryFeed {
  final controller = StreamController<TavernIslandStory>();

  Future<void> close() async {
    if (controller.hasListener) throw StateError('Unmount the story provider before closing its test feed.');
    // Not awaited: a single-subscription controller whose listener cancelled
    // never completes close()'s Future (it has no one to send done to).
    unawaited(controller.close());
  }
}

class _Settings extends TavernSettingsController {
  _Settings(this.noScripts, {this.loaded = true});

  final bool loaded;

  void replace(TavernSettings value) => state = value;

  final bool noScripts;

  void enableLowPower() => state = state.copyWith(lowPower: true);

  @override
  TavernSettings build() => TavernSettings(islandNoScripts: noScripts, loaded: loaded);
}

class _UnavailableWebViewPlatform extends WebViewPlatform {}

class _WebViewPlatform extends WebViewPlatform {
  final controllers = <_Controller>[];
  Completer<void>? firstSetup;

  @override
  PlatformWebViewController createPlatformWebViewController(PlatformWebViewControllerCreationParams params) {
    final controller = _Controller(params, firstSetup);
    firstSetup = null;
    controllers.add(controller);
    return controller;
  }

  @override
  PlatformNavigationDelegate createPlatformNavigationDelegate(PlatformNavigationDelegateCreationParams params) =>
      _Navigation(params);

  @override
  PlatformWebViewWidget createPlatformWebViewWidget(PlatformWebViewWidgetCreationParams params) => _WebView(params);
}

class _Controller extends PlatformWebViewController {
  _Controller(super.params, this.firstSetup) : super.implementation();

  Completer<void>? firstSetup;

  _Navigation? delegate;
  JavaScriptChannelParams? channel;

  void post(String text) => channel!.onMessageReceived(JavaScriptMessage(message: text));
  bool keepDelegate = false;
  final scripts = <String>[];
  final documents = <String>[];
  List<String> get commands => scripts;
  Completer<void>? holdSetup;

  void reportHeight([int page = 1]) =>
      post(jsonEncode({'type': 'height', 'page': page, 'height': 48}));
  final baseUrls = <String?>[];
  void height(int value, {int page = 1}) =>
      post(jsonEncode({'type': 'height', 'page': page, 'height': value}));

  @override
  Future<void> loadHtmlString(String html, {String? baseUrl}) async {
    documents.add(html);
    baseUrls.add(baseUrl);
  }

  @override
  Future<void> setJavaScriptMode(JavaScriptMode javaScriptMode) async {
    final wait = firstSetup;
    firstSetup = null;
    if (wait != null) await wait.future;
    final hold = holdSetup;
    holdSetup = null;
    if (hold != null) await hold.future;
  }

  @override
  Future<void> setBackgroundColor(Color color) async {}

  @override
  Future<void> addJavaScriptChannel(JavaScriptChannelParams javaScriptChannelParams) async {
    // Also cover a platform which keeps the first channel across navigations.
    channel ??= javaScriptChannelParams;
  }

  @override
  Future<void> setPlatformNavigationDelegate(PlatformNavigationDelegate handler) async {
    if (keepDelegate) throw StateError('The platform kept its previous delegate.');
    delegate = handler as _Navigation;
  }

  @override
  Future<void> runJavaScript(String javaScript) async {
    scripts.add(javaScript);
  }
}

class _Navigation extends PlatformNavigationDelegate {
  _Navigation(super.params) : super.implementation();

  PageEventCallback? finished;

  @override
  Future<void> setOnNavigationRequest(NavigationRequestCallback onNavigationRequest) async {}

  @override
  Future<void> setOnPageFinished(PageEventCallback onPageFinished) async {
    finished = onPageFinished;
  }
}

class _WebView extends PlatformWebViewWidget {
  _WebView(super.params) : super.implementation();

  @override
  Widget build(BuildContext context) => const _NativeSurface();
}

class _NativeSurface extends StatelessWidget {
  const _NativeSurface();

  @override
  Widget build(BuildContext context) => const SizedBox();
}
