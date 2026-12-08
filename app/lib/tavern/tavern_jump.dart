// Going to a message in a chat's story (a search hit, and whatever else
// points at one): whoever found it asks here; the chat page loads back far
// enough, scrolls it into view, and clears the ask.

import 'package:flutter/rendering.dart' show RenderSliverMultiBoxAdaptor;
import 'package:flutter/widgets.dart' show ScrollMetrics;
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The message [chatId]'s page should go to, or null.
final tavernJumpProvider = NotifierProvider.family<TavernJump, String?, String>(TavernJump.new);

class TavernJump extends Notifier<String?> {
  TavernJump(this.chatId);

  final String chatId;

  @override
  String? build() => null;

  /// Go to [nodeId] (already on the current path: switch its branch first).
  void go(String nodeId) => state = nodeId;

  /// The page has gone there (or given up).
  void done() => state = null;
}

/// Bounds learned from the laid-out rows while locating one message.
class TavernJumpBounds {
  double? _newer;
  double? _older;

  double towardNewer(double pixels, double minimum) {
    _older = pixels;
    if (_newer case final edge? when edge >= pixels) _newer = null;
    return _newer ?? minimum;
  }

  double towardOlder(double pixels, double maximum) {
    _newer = pixels;
    if (_older case final edge? when edge <= pixels) _older = null;
    return _older ?? maximum;
  }

  /// Advances the search only when its target is outside the laid-out child range.
  double? nextOffset(ScrollMetrics position, RenderSliverMultiBoxAdaptor list, int target, {required bool initial}) {
    final head = list.firstChild;
    final tail = list.lastChild;
    if (head == null || tail == null) return null;
    final first = list.indexOf(head);
    final last = list.indexOf(tail);
    final pixels = position.pixels;
    final double edge;
    if (target < first) {
      edge = towardNewer(pixels, position.minScrollExtent);
    } else if (target > last) {
      edge = towardOlder(pixels, position.maxScrollExtent);
    } else {
      return null;
    }
    final delta = edge - pixels;
    final step = position.viewportDimension * 0.8;
    final next = initial
        ? pixels + delta.clamp(-step, step)
        : delta.abs() <= position.viewportDimension ? edge : (edge + pixels) / 2;
    return next.clamp(position.minScrollExtent, position.maxScrollExtent);
  }
}
