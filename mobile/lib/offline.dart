import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';
import 'package:cryptography/cryptography.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdfx/pdfx.dart';
import 'client.dart';

final algorithm=AesGcm.with256bits();

Future<List<int>> derive(String phrase,List<int> salt) async {
  final kdf=Pbkdf2(macAlgorithm:Hmac.sha256(),iterations:600000,bits:256);
  return (await kdf.deriveKeyFromPassword(password:phrase,nonce:salt)).extractBytes();
}

Future<SecretKey> localKey(String phrase,List<int> salt) async =>
    SecretKey(await Isolate.run(()=>derive(phrase,salt)));

Future<Uint8List> sealOffline(SecretKey key,String id,List<int> raw) async =>
    (await algorithm.encrypt(raw,secretKey:key,aad:utf8.encode(id))).concatenation();

Future<Uint8List> readOffline(SecretKey key,String id,List<int> bytes) async {
  final box=SecretBox.fromConcatenation(bytes,nonceLength:12,macLength:16);
  return Uint8List.fromList(await algorithm.decrypt(box,secretKey:key,aad:utf8.encode(id)));
}

class OfflineVault {
  final Directory dir;
  final SecretKey key;
  OfflineVault(this.dir,this.key);
  static const store=FlutterSecureStorage();

  static Future<OfflineVault> unlock(Uri origin,String login,String phrase,{bool create=false}) async{
    if(phrase.length<12)throw const Problem('Phrase locale de 12 caractères minimum.');
    final identity='${origin.origin}/${login.trim().toLowerCase()}';
    final tag=base64Url.encode((await Sha256().hash(utf8.encode(identity))).bytes);
    final dir=Directory('${(await getApplicationSupportDirectory()).path}/vault-$tag');
    final marker=File('${dir.path}/check');
    var salt=await store.read(key:tag);
    if(!await marker.exists()&&!create)throw const Problem('Aucun coffre local pour ce compte.');
    if(salt==null){
      if(await marker.exists())throw const Problem('Clé de cet appareil indisponible.');
      salt=base64Encode(await (await algorithm.newSecretKey()).extractBytes());
      await store.write(key:tag,value:salt);
    }
    final key=await localKey(phrase,base64Decode(salt));
    if(await marker.exists()){
      try{
        await readOffline(key,tag,await marker.readAsBytes());
      }catch(_){throw const Problem('Phrase locale incorrecte ou coffre endommagé.');}
    }else{
      await dir.create(recursive:true);
      await marker.writeAsBytes(await sealOffline(key,tag,utf8.encode('Secupapper')),flush:true);
    }
    return OfflineVault(dir,key);
  }

  Future<void> save(Json doc,Uint8List raw)async{
    final id=doc['id'].toString();
    final meta=utf8.encode(jsonEncode({'id':id,'name':doc['name'],'ext':doc['ext']}));
    final content=await sealOffline(key,id,raw);
    final header=await sealOffline(key,'header/$id',meta);
    final tmp=File('${dir.path}/$id.tmp');
    await tmp.writeAsBytes(content,flush:true);
    await tmp.rename('${dir.path}/$id.bin');
    await File('${dir.path}/$id.meta').writeAsBytes(header,flush:true);
  }

  Future<List<Json>> list()async{
    final docs=<Json>[];
    await for(final file in dir.list()){
      if(file is! File||!file.path.endsWith('.meta'))continue;
      final id=file.uri.pathSegments.last.split('.').first;
      final raw=await readOffline(key,'header/$id',await file.readAsBytes());
      docs.add(jsonDecode(utf8.decode(raw)) as Json);
    }
    return docs;
  }

  Future<Uint8List> open(String id)async =>
      readOffline(key,id,await File('${dir.path}/$id.bin').readAsBytes());

  Future<void> remove(String id)async{
    for(final ext in ['bin','meta']){
      final file=File('${dir.path}/$id.$ext');
      if(await file.exists())await file.delete();
    }
  }
}

Future<String?> askPhrase(BuildContext context) async{
  String value='';
  return showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
    title:const Text('Coffre hors connexion'),
    content:Column(mainAxisSize:MainAxisSize.min,children:[
      const Text('À la première copie, choisissez une phrase locale distincte de votre mot de passe. Elle reste nécessaire après déconnexion. Aucune récupération possible.'),
      TextField(obscureText:true,autocorrect:false,onChanged:(s)=>value=s,
        decoration:const InputDecoration(labelText:'Phrase locale · 12 caractères')),
    ]),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Annuler')),
    FilledButton(onPressed:()=>Navigator.pop(ctx,value),child:const Text('Continuer'))]));
}

class OfflineScreen extends StatefulWidget {
  final OfflineVault vault;
  const OfflineScreen(this.vault,{super.key});
  @override
  State<OfflineScreen> createState()=>_OfflineScreenState();
}

class _OfflineScreenState extends State<OfflineScreen> with WidgetsBindingObserver {
  @override
  void initState(){super.initState();WidgetsBinding.instance.addObserver(this);}
  @override
  void dispose(){WidgetsBinding.instance.removeObserver(this);super.dispose();}
  @override
  void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.paused&&mounted)Navigator.of(context).popUntil((route)=>route.isFirst);
  }

  Future<void> view(Json d)async{
    try{
      final bytes=await widget.vault.open(d['id']);
      if(!mounted)return;
      final pdf=d['ext']=='pdf'?PdfControllerPinch(document:PdfDocument.openData(bytes)):null;
      try{
        await Navigator.push(context,MaterialPageRoute<void>(builder:(_)=>Scaffold(
          appBar:AppBar(title:Text(d['name'])),
          body:pdf==null?Center(child:InteractiveViewer(child:Image.memory(bytes))):PdfViewPinch(controller:pdf))));
      }finally{pdf?.dispose();}
    }catch(_){
      if(mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Lecture locale impossible.')));
    }
  }

  @override
  Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('Hors connexion')),
    body:FutureBuilder<List<Json>>(future:widget.vault.list(),builder:(ctx,snapshot){
      if(snapshot.hasError)return const Center(child:Text('Coffre local illisible.'));
      if(!snapshot.hasData)return const Center(child:CircularProgressIndicator());
      if(snapshot.data!.isEmpty)return const Center(child:Text('Aucune copie sur cet appareil.'));
      return ListView(children:[for(final doc in snapshot.data!) ListTile(
        leading:const Icon(Icons.lock_outline),title:Text(doc['name']),onTap:()=>view(doc),
        trailing:IconButton(tooltip:'Effacer la copie locale',icon:const Icon(Icons.delete_outline),onPressed:()async{
          await widget.vault.remove(doc['id']);
          if(mounted)setState((){});
        }))]);
    }));
}
