// ignore_for_file: depend_on_referenced_packages
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

/// Only the native web view boundary is replaced. The application builds
/// the document, receives its real ready message, and sends its usual commands.
class SearchCanvasPlatform extends WebViewPlatform {
  late SearchCanvasController controller;

  @override
  PlatformWebViewController createPlatformWebViewController(PlatformWebViewControllerCreationParams params) =>
      controller = SearchCanvasController(params);

  @override
  PlatformNavigationDelegate createPlatformNavigationDelegate(PlatformNavigationDelegateCreationParams params) =>
      _Navigation(params);

  @override
  PlatformWebViewWidget createPlatformWebViewWidget(PlatformWebViewWidgetCreationParams params) => _WebView(params);
}

class SearchCanvasController extends PlatformWebViewController {
  SearchCanvasController(super.params) : super.implementation();

  String document = '';
  final operations = <String?>[];
  late JavaScriptChannelParams bridge;
  bool holdNextDraw = false;
  Completer<Object>? pendingDraw;

  @override
  Future<void> loadHtmlString(String html, {String? baseUrl}) async {
    document = html;
    operations.clear();
  }

  @override
  Future<void> runJavaScript(String javaScript) async => operations.add(javaScript);

  @override
  Future<Object> runJavaScriptReturningResult(String javaScript) async {
    operations.add(javaScript);
    if (holdNextDraw && javaScript.contains('dsh.render(')) {
      holdNextDraw = false;
      final draw = pendingDraw = Completer<Object>();
      return draw.future;
    }
    return true;
  }

  @override
  Future<void> addJavaScriptChannel(JavaScriptChannelParams channel) async => bridge = channel;

  @override
  Future<void> setJavaScriptMode(JavaScriptMode javaScriptMode) async {}

  @override
  Future<void> setBackgroundColor(Color color) async {}

  @override
  Future<void> setPlatformNavigationDelegate(PlatformNavigationDelegate handler) async {}

  void receive(Object? packet) => bridge.onMessageReceived(JavaScriptMessage(message: jsonEncode(packet)));

  Future<Map<String, dynamic>> replay({String? target, bool beforeDraw = false, List<Object?>? commands}) async {
    final dir = Directory.systemTemp.createTempSync('canvas-search-');
    try {
      final input = File('${dir.path}/commands.json');
      input.writeAsStringSync(jsonEncode({
        'html': document,
        'operations': commands ?? operations,
        'target': target,
        'beforeDraw': beforeDraw,
      }));
      final result = await Process.run('node', ['test/tavern/support/canvas_search_jump.mjs', input.path]);
      if (result.exitCode != 0) throw StateError('${result.stdout}\n${result.stderr}');
      return jsonDecode(result.stdout as String) as Map<String, dynamic>;
    } finally {
      dir.deleteSync(recursive: true);
    }
  }
}

class _Navigation extends PlatformNavigationDelegate {
  _Navigation(super.params) : super.implementation();

  @override
  Future<void> setOnNavigationRequest(NavigationRequestCallback onNavigationRequest) async {}

  @override
  Future<void> setOnPageFinished(PageEventCallback onPageFinished) async {}
}

class _WebView extends PlatformWebViewWidget {
  _WebView(super.params) : super.implementation();

  @override
  Widget build(BuildContext context) => const SizedBox.expand();
}

class UnavailableSearchPlatform extends WebViewPlatform {}
