import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'social_store.dart';

/// The room can stop listening between two heartbeats. Keep the monotonic
/// deadline in the app container; SQLite remembers the wall time on restart.
final socialPulseCadenceProvider = Provider<SocialPulseCadence>((ref) {
  final clock = Stopwatch()..start();
  return SocialPulseCadence(() => clock.elapsed);
});

class SocialPulseCadence {
  SocialPulseCadence(this._elapsed);

  final Duration Function() _elapsed;
  Duration _due = Duration.zero;

  Duration get remaining {
    final wait = _due - _elapsed();
    return wait.isNegative ? Duration.zero : wait;
  }

  /// A failed POST might have reached the relay. Reserve before dispatch and
  /// keep the deadline even if the room closes or the response is lost.
  bool reserve(Duration Function() reserveDurably) {
    if (remaining > Duration.zero) return false;
    final wait = reserveDurably();
    final canPost = wait == Duration.zero;
    _due = _elapsed() + (canPost ? SocialStore.pulseInterval : wait);
    return canPost;
  }
}
