final _email = RegExp(
  r"[\p{L}\p{M}\p{N}_.!#$%&'*+/=?^`{|}~-]+@[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)+",
  unicode: true,
);
final _url = RegExp(r'''(?:[a-z][\w+.-]*://|\bwww\.)[^\s<>"'，。！？；、]+''', caseSensitive: false);

void main() {
 for (final s in ['x'*1200, '叶'*1200, '小路'*2400, 'o'*2000+' trail@example.org']) {
  for(final exp in [_email, _url]) {
   final watch=Stopwatch()..start();
   final n=exp.allMatches(s).length;
   print('${s.length} ${s[0]} ${exp==_email?'email':'url'} n=$n us=${watch.elapsedMicroseconds}');
  }
 }
}
