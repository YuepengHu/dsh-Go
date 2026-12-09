// The project's star count on GitHub, for the foot of 来过的日子. Asked of the
// share host (GET /api/github/stars, which keeps GitHub's answer ten minutes),
// since phones reach it where GitHub may not, and only when the calendar opens:
// nothing is sent while nobody looks.

import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;

import '../whale_island/whale_island_client.dart' show whaleIslandOriginProvider;

/// Null until a count has come.
final githubStarsProvider = NotifierProvider<GithubStars, int?>(GithubStars.new);

class GithubStars extends Notifier<int?> {
  DateTime? _answered;

  @override
  int? build() => null;

  /// Asks unless the last answer is under ten minutes old. Offline, or with
  /// the host out of reach, the last count stays.
  Future<void> refresh() async {
    final answered = _answered;
    if (answered != null && DateTime.now().difference(answered) < const Duration(minutes: 10)) return;
    try {
      final response = await http
          .get(ref.read(whaleIslandOriginProvider).resolve('/api/github/stars'))
          .timeout(const Duration(seconds: 10));
      if (response.statusCode != 200) return;
      final stars = (jsonDecode(response.body) as Map<String, Object?>)['stars'];
      if (stars is int && stars >= 0 && ref.mounted) {
        _answered = DateTime.now();
        state = stars;
      }
    } on Object {
      // Kept as it was.
    }
  }
}
