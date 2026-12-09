// Explicit unused keystore boundary, not production storage.
class AndroidOptions {
  const AndroidOptions({this.resetOnError = true});

  final bool resetOnError;
}

class FlutterSecureStorage {
  const FlutterSecureStorage({this.aOptions = const AndroidOptions()});

  final AndroidOptions aOptions;
  Future<String?> read({required String key}) => throw UnimplementedError();
  Future<void> write({required String key, required String? value}) => throw UnimplementedError();
  Future<void> delete({required String key}) => throw UnimplementedError();
}
