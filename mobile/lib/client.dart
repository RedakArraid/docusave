import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

typedef Json = Map<String, dynamic>;
const maxBytes = 15 * 1024 * 1024;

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
  const Problem(this.message,[this.code = 0]);
  @override
  String toString() => message;
}

class ImportItem {
  final String name, category;
  final Uint8List bytes;
  ImportItem(this.name, this.category, this.bytes) {
    if (bytes.isEmpty || bytes.length > maxBytes) {
      throw const Problem('Fichier vide ou supérieur à 15 Mo.');
    }
  }
  String get header => Uri.encodeComponent(jsonEncode({
    'name':name,'cat':category,'source':'Mobile','due':''
  }));
}

class VaultApi {
  final Uri origin;
  final HttpClient _client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
  Cookie? _cookie;
  VaultApi(this.origin);
  void close(){
    _cookie = null;
    _client.close(force:true);
  }

  Future<dynamic> call(String path,{Json? data, ImportItem? upload, bool binary=false}) async {
    final post = data != null || upload != null;
    final req = await _client.openUrl(post ? 'POST' : 'GET',origin.resolve('/api/$path'));
    req.followRedirects=false;
    if (_cookie != null) req.cookies.add(_cookie!);
    if (post) {
      req.headers.set('X-Docusave','1');
      req.headers.contentType=upload==null ? ContentType.json : ContentType.binary;
      if (upload!=null) req.headers.set('X-Document',upload.header);
      final raw=upload?.bytes ?? utf8.encode(jsonEncode(data));
      req.contentLength=raw.length;
      req.add(raw);
    }
    final res=await req.close().timeout(const Duration(seconds:90));
    final body=BytesBuilder(copy:false);
    await for(final chunk in res.timeout(const Duration(seconds:40))){
      if(body.length+chunk.length>maxBytes+1024) throw const Problem('Réponse trop volumineuse.');
      body.add(chunk);
    }
    final bytes=body.takeBytes();
    if(res.statusCode<200 || res.statusCode>=300){
      String message='Service indisponible (${res.statusCode}).';
      try{
        final error=jsonDecode(utf8.decode(bytes));
        if(error['detail'] is String) message=error['detail'];
      }catch(_){}
      throw Problem(message,res.statusCode);
    }
    for(final cookie in res.cookies){
      if(cookie.name=='ds') _cookie=cookie;
    }
    return binary ? bytes : jsonDecode(utf8.decode(bytes));
  }
}

List<Json> filterDocs(List<Json> docs,String search,int tab) {
  final key=search.trim().toLowerCase();
  return docs.where((d) => (tab!=1 || d['favorite']==1) &&
    [d['name'],d['cat'],d['source']].join(' ').toLowerCase().contains(key)).toList();
}
