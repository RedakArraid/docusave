import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

typedef Json = Map<String, dynamic>;
const maxBytes = 25 * 1024 * 1024;
const chunkSize = 1024 * 1024;

Uri serverOrigin(String text) {
  final uri = Uri.tryParse(text.trim());
  if (uri == null || uri.scheme != 'https' || uri.host.isEmpty ||
      uri.userInfo.isNotEmpty || uri.hasFragment || uri.hasQuery ||
      (uri.path.isNotEmpty && uri.path != '/')) {
    throw const Problem('Saisissez uniquement l’adresse HTTPS de votre serveur.');
  }
  return Uri.parse(uri.origin);
}

class Problem implements Exception {
  final String message;
  final int code;
  const Problem(this.message, [this.code = 0]);
  @override
  String toString() => message;
}

class ImportItem {
  final String name, category;
  final String? folderId;
  final Uint8List bytes;
  ImportItem(this.name, this.category, this.bytes, {this.folderId}) {
    if (bytes.isEmpty || bytes.length > maxBytes) {
      throw const Problem('Fichier vide ou supérieur à 25 Mo.');
    }
  }
  String get header => Uri.encodeComponent(jsonEncode({
    'name': name,
    'cat': category,
    'source': 'Mobile',
    'due': '',
  }));
}

abstract class TokenStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class SecureTokenStore implements TokenStore {
  final FlutterSecureStorage _storage = const FlutterSecureStorage();
  @override
  Future<String?> read(String key) => _storage.read(key: key);
  @override
  Future<void> write(String key, String value) => _storage.write(key: key, value: value);
  @override
  Future<void> delete(String key) => _storage.delete(key: key);
}

class MemoryTokenStore implements TokenStore {
  final Map<String, String> _map = {};
  @override
  Future<String?> read(String key) async => _map[key];
  @override
  Future<void> write(String key, String value) async => _map[key] = value;
  @override
  Future<void> delete(String key) async => _map.remove(key);
}

class VaultApi {
  final Uri origin;
  final TokenStore tokenStore;
  final HttpClient _client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
  String? _accessToken;
  String? _refreshToken;

  VaultApi(this.origin, {TokenStore? tokenStore}) : tokenStore = tokenStore ?? SecureTokenStore();

  String get _accessKey => 'ds_access_${origin.host}';
  String get _refreshKey => 'ds_refresh_${origin.host}';

  Future<void> loadTokens() async {
    _accessToken = await tokenStore.read(_accessKey);
    _refreshToken = await tokenStore.read(_refreshKey);
  }

  Future<void> saveTokens(String access, String refresh) async {
    _accessToken = access;
    _refreshToken = refresh;
    await tokenStore.write(_accessKey, access);
    await tokenStore.write(_refreshKey, refresh);
  }

  Future<void> clearTokens() async {
    _accessToken = null;
    _refreshToken = null;
    await tokenStore.delete(_accessKey);
    await tokenStore.delete(_refreshKey);
  }

  bool get hasSession => (_refreshToken ?? '').isNotEmpty || (_accessToken ?? '').isNotEmpty;

  void close() {
    _client.close(force: true);
  }

  Future<bool> refreshSession() async {
    final rt = _refreshToken;
    if (rt == null || rt.isEmpty) return false;
    try {
      final res = await _rawRequest('POST', '/api/v1/auth/refresh', data: {'refresh_token': rt}, retry: false) as Json;
      await saveTokens(res['access_token'] as String, res['refresh_token'] as String);
      return true;
    } catch (_) {
      await clearTokens();
      return false;
    }
  }

  Future<dynamic> call(
    String path, {
    String? method,
    Json? data,
    Uint8List? rawBody,
    String? contentType,
    bool binary = false,
  }) async {
    final normalizedPath = path.startsWith('/') ? path : '/api/v1/$path';
    final verb = method ?? ((data != null || rawBody != null) ? 'POST' : 'GET');
    return _rawRequest(verb, normalizedPath, data: data, rawBody: rawBody, contentType: contentType, binary: binary);
  }

  Future<dynamic> uploadResumable(ImportItem item, {void Function(double progress)? onProgress}) async {
    final init = await call(
      'documents/uploads/init',
      data: {
        'filename': '${item.name}.pdf',
        'total_size': item.bytes.length,
        'folder_id': item.folderId,
        'source': 'Mobile',
        'due_date': '',
      },
    ) as Json;
    final uploadId = init['upload_id'] as String;
    final cSize = (init['chunk_size'] as int?) ?? chunkSize;
    final totalChunks = init['total_chunks'] as int;

    for (var i = 0; i < totalChunks; i++) {
      final start = i * cSize;
      final end = (start + cSize > item.bytes.length) ? item.bytes.length : start + cSize;
      final chunk = item.bytes.sublist(start, end);
      await call(
        'documents/uploads/$uploadId/chunks/$i',
        method: 'PUT',
        rawBody: chunk,
        contentType: 'application/octet-stream',
      );
      onProgress?.((i + 1) / totalChunks * 0.9);
    }

    final doc = await call('documents/uploads/$uploadId/complete', data: {});
    onProgress?.(1.0);
    return doc;
  }

  Future<dynamic> _rawRequest(
    String method,
    String path, {
    Json? data,
    Uint8List? rawBody,
    String? contentType,
    bool binary = false,
    bool retry = true,
  }) async {
    final req = await _client.openUrl(method, origin.resolve(path));
    req.followRedirects = false;
    if (_accessToken != null && _accessToken!.isNotEmpty) {
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $_accessToken');
    }
    if (method != 'GET' && method != 'HEAD') {
      req.headers.set('X-Secupapper', '1');
    }
    if (rawBody != null) {
      req.headers.set(HttpHeaders.contentTypeHeader, contentType ?? 'application/octet-stream');
      req.contentLength = rawBody.length;
      req.add(rawBody);
    } else if (data != null) {
      final encoded = utf8.encode(jsonEncode(data));
      req.headers.contentType = ContentType.json;
      req.contentLength = encoded.length;
      req.add(encoded);
    }

    final res = await req.close().timeout(const Duration(seconds: 90));
    final body = BytesBuilder(copy: false);
    await for (final chunk in res.timeout(const Duration(seconds: 40))) {
      if (body.length + chunk.length > maxBytes + 4096) {
        throw const Problem('Réponse trop volumineuse.');
      }
      body.add(chunk);
    }
    final bytes = body.takeBytes();

    if (res.statusCode == 401 && retry && !path.contains('/auth/login') && !path.contains('/auth/refresh')) {
      final refreshed = await refreshSession();
      if (refreshed) {
        return _rawRequest(method, path, data: data, rawBody: rawBody, contentType: contentType, binary: binary, retry: false);
      }
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      String message = 'Service indisponible (${res.statusCode}).';
      try {
        final error = jsonDecode(utf8.decode(bytes));
        if (error['detail'] is String) message = error['detail'];
      } catch (_) {}
      throw Problem(message, res.statusCode);
    }

    if (binary) return bytes;
    if (bytes.isEmpty) return <String, dynamic>{};
    return jsonDecode(utf8.decode(bytes));
  }
}

List<Json> filterDocs(List<Json> docs, String search, int tab) {
  final key = search.trim().toLowerCase();
  return docs.where((d) {
    final isFav = d['favorite'] == true || d['favorite'] == 1;
    if (tab == 1 && !isFav) return false;
    final hay = [d['name'], d['folder_name'] ?? d['cat'] ?? '', d['source'] ?? ''].join(' ').toLowerCase();
    return hay.contains(key);
  }).toList();
}
