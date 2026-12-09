// Going to a message in a chat's story (a search hit, and whatever else
// points at one): whoever found it asks here; the chat page loads back far
// enough, scrolls it into view, and clears the ask.

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'tavern_provider.dart';

/// The message [chatId]'s page should go to, or null.
final tavernJumpProvider = NotifierProvider.family<TavernJump, String?, String>(TavernJump.new);

class TavernJump extends Notifier<String?> {
  TavernJump(this.chatId);

  final String chatId;

  @override
  String? build() => null;

  var _selection = 0;
  Future<void>? _selecting;

  /// A new branch choice supersedes any destination still waiting to be sent.
  int beginSelection() => ++_selection;

  /// Finish the active branch write before taking the last confirmed destination.
  Future<int> select(String nodeId) async {
    final choice = beginSelection();
    final tavern = ref.read(tavernProvider);
    final previous = _selecting;
    if (previous != null) {
      await previous;
      if (choice != _selection) return choice;
    }
    final done = Completer<void>();
    _selecting = done.future;
    try {
      await tavern.selectSibling(chatId, nodeId);
    } on Object {
      if (choice == _selection) rethrow;
    } finally {
      _selecting = null;
      done.complete();
    }
    return choice;
  }

  /// Whether this is still the last branch choice made in this chat.
  bool isCurrent(int choice) => choice == _selection;

  /// Go to [nodeId] (already on the current path: switch its branch first).
  void go(String nodeId) => state = nodeId;

  /// The page has gone there (or given up).
  void done() => state = null;
}
