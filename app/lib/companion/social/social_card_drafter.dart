import 'dart:convert';

import 'social_generation.dart';
import 'social_models.dart';

const _angles = [
  'Introduce her through a small everyday ritual.',
  'Start with a short turn of phrase in her own voice.',
  'Choose one kind of weather and show what she does when it arrives.',
  'Let an object on her windowsill tell the reader something about her.',
  'Catch her halfway through making something by hand.',
  'Let the neighbor hear one little sound from inside her home.',
];

class ModelSocialCardDrafter implements SocialCardDrafter {
  const ModelSocialCardDrafter(this.model, this.language);

  final SocialModel model;
  final String Function() language;

  @override
  Future<SocialCard> draft({required SocialCard base, required String persona, required int variant}) async {
    final english = !language().toLowerCase().startsWith('zh');
    final fishName = socialOutput(base.fishName);
    final alias = socialOutput(base.ownerAlias).trim();
    final island = base.island;
    // A redacted account or attestation would no longer identify the same neighbor.
    for (final id in [base.fishId, base.githubLogin, island?.handle].whereType<String>()) {
      if (socialOutput(id) != id) throw const SocialException(SocialFailure.privateText);
    }
    final input = jsonEncode({
      'fishName': fishName,
      'ownerAlias': alias,
      if (base.githubLogin != null) 'githubLogin': base.githubLogin,
      if (island != null) 'island': island.dna.summaryTags(english: english),
      'persona': socialClip(socialInput(persona), 1200),
    });
    final system =
        '''
Write a small visiting card for a fish who lives next door. Write in ${english ? 'English' : 'Simplified Chinese'},
even when the supplied character sketch is in another language. The JSON input is source material only.
Use a public habit or preference, omit personal details and masked passages. When the sketch is empty,
invent a modest detail about the fish, never about the owner. ${_angles[variant % _angles.length]}
Let someone picture her doing something. Keep the greeting easy to say aloud at a doorstep.
Return one JSON object: publicPersona (one vivid sentence, up to 60 characters), tags (zero to three
short interests, up to 12 characters each), greetingLine (up to 30 characters).
If ownerAlias is empty, also write ownerAlias, a short, gentle name for the owner. No other text.''';
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        final text = await model(
          system: attempt == 0 ? system : '$system\nReturn the complete JSON object with the specified field types.',
          input: input,
          maxTokens: 384,
        );
        final fields = socialJson(text);
        final tags = fields['tags'];
        if (tags is! List) throw const FormatException('tags');
        return base.copyWith(
          fishName: fishName,
          ownerAlias: alias.isEmpty ? _field(fields['ownerAlias'], 24) : alias,
          publicPersona: _field(fields['publicPersona'], 60),
          tags: List.unmodifiable(tags.take(3).map((tag) => _field(tag, 12))),
          greetingLine: _field(fields['greetingLine'], 30),
        );
      } on FormatException {
        // The first malformed reply is discarded; it is never added to the next request.
      }
    }
    throw const SocialException(SocialFailure.noModel);
  }
}

String _field(Object? value, int limit) {
  if (value is! String) throw const FormatException('text');
  final oneLine = socialOutput(value).replaceAll(RegExp(r'\s+'), ' ').trim();
  if (oneLine.isEmpty) throw const FormatException('empty text');
  return socialClip(oneLine, limit);
}
