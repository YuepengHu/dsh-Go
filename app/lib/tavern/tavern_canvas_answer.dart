import 'dart:convert';

/// The reply sent back to the canvas page that made the call.
String tavernCanvasAnswerJs(Object? method, Map<String, Object?> reply) =>
    'window.dsh&&dsh.answer(${jsonEncode(reply)})';
