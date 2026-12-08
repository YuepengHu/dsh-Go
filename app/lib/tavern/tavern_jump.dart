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
  static const probeLimit = 60;

  double? _newer;
  double? _older;
  double _stride = 0;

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
  double? nextOffset(ScrollMetrics position, RenderSliverMultiBoxAdaptor list, int target, {required int probe}) {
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
    final double next;
    if (_newer != null && _older != null) {
      _stride = 0;
      next = delta.abs() <= position.viewportDimension ? edge : (edge + pixels) / 2;
    } else {
      // Grow outwards without jumping beyond a nearby target's neighbourhood.
      final toOlder = target > last;
      final gap = toOlder ? target - last : first - target;
      final unit = position.viewportDimension * 0.8;
      final local = unit * (gap / (last - first + 1)).ceil();
      // The laid-out edge can itself be a long message extending beyond this viewport.
      final origin = list.constraints.scrollOffset;
      final leading = list.childScrollOffset(toOlder ? tail : head) ?? origin;
      final known = toOlder ? leading + tail.size.height - origin - position.viewportDimension : origin - leading;
      final cap = local > known ? local : known;
      _stride = (probe == 0 || _stride == 0 ? unit : _stride * 2).clamp(0.0, cap);
      next = pixels + delta.clamp(-_stride, _stride);
    }
    return next.clamp(position.minScrollExtent, position.maxScrollExtent);
  }
}
