import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';
import 'client.dart';
import 'offline.dart';
import 'package:pdf/widgets.dart' as pdf;
import 'package:cunning_document_scanner/cunning_document_scanner.dart';

void main() => runApp(const Docusave());

class Docusave extends StatelessWidget {
  const Docusave({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title:'Docusave', debugShowCheckedModeBanner:false,
    locale:const Locale('fr'),supportedLocales:const [Locale('fr')],
    localizationsDelegates:GlobalMaterialLocalizations.delegates,
    theme:ThemeData(useMaterial3:true,colorSchemeSeed:const Color(0xff007564),
      scaffoldBackgroundColor:const Color(0xfff5f8fa),
      inputDecorationTheme:const InputDecorationTheme(filled:true,fillColor:Colors.white,
        border:OutlineInputBorder(borderRadius:BorderRadius.all(Radius.circular(14))))),
    home:const Vault(),
  );
}

class Vault extends StatefulWidget {
  const Vault({super.key});
  @override
  State<Vault> createState()=>_VaultState();
}

class _VaultState extends State<Vault> {
  final host=TextEditingController(text:const String.fromEnvironment('DOCUSAVE_URL'));
  final email=TextEditingController(), password=TextEditingController(), otp=TextEditingController();
  final sms=TextEditingController();
  final search=TextEditingController();
  VaultApi? api;
  Json? profile;
  ImportItem? pending;
  bool busy=false, register=false;
  int tab=0;
  String category='Personnel';

  @override
  void dispose(){
    api?.close();
    for(final c in [host,email,password,otp,search,sms]){c.dispose();}
    super.dispose();
  }

  void notify(String text){
    if(mounted) ScaffoldMessenger.of(context)..hideCurrentSnackBar()..showSnackBar(SnackBar(content:Text(text)));
  }

  void reset(){
    api?.close();
    api=null;
    pending=null;
    profile=null;
    tab=0;
    register=false;
    password.clear();otp.clear();sms.clear();search.clear();
  }

  Future<void> run(Future<void> Function() task) async {
    if(busy)return;
    setState(()=>busy=true);
    try{
      await task();
    }on Problem catch(e){
      if(e.code==401)reset();
      if(e.code==409 && pending!=null)pending=null;
      notify(e.message);
    }on PlatformException{
      notify('Accès au fichier ou à la caméra indisponible.');
    }catch(_){
      notify('Opération interrompue. Vérifiez le réseau et votre serveur.');
    }finally{
      if(mounted)setState(()=>busy=false);
    }
  }

  Future<void> refresh()async{
    profile=await api!.call('mobile') as Json;
  }

  Future<void> requestSms()async{
    final client=VaultApi(serverOrigin(host.text));
    try{
      await client.call('sms',data:{'phone':email.text.trim()});
      notify('Vérifiez vos SMS.');
    }finally{client.close();}
  }

  Future<void> offline([Json? doc])async{
    final origin=serverOrigin(host.text);
    if(email.text.trim().isEmpty)throw const Problem('Saisissez votre identifiant et votre serveur.');
    final phrase=await askPhrase(context);
    if(phrase==null||!mounted)return;
    final vault=await OfflineVault.unlock(origin,email.text,phrase,create:doc!=null);
    if(doc!=null){
      final bytes=await api!.call('file/${doc["id"]}',binary:true) as Uint8List;
      await vault.save(doc,bytes);
      notify('Copie chiffrée enregistrée sur cet appareil.');
    }else if(mounted){
      await Navigator.push(context,MaterialPageRoute<void>(builder:(_)=>OfflineScreen(vault)));
    }
  }

  Future<void> scan()async{
    final result=await CunningDocumentScanner.scanDocuments(noOfPages:5);
    if(result==null||result.images.isEmpty)return;
    final document=pdf.Document();
    final files=result.images.map((path)=>File(path)).toList();
    try{
      if(result.discardedPages>0||files.length>5)throw const Problem('Cinq pages maximum par PDF.');
      var total=0;
      for(final file in files){
        total+=await file.length();
        if(total>maxBytes)throw const Problem('Images trop volumineuses. Scannez moins de pages.');
        final image=pdf.MemoryImage(await file.readAsBytes());
        document.addPage(pdf.Page(build:(_)=>pdf.Center(child:pdf.Image(image,fit:pdf.BoxFit.contain))));
      }
      pending=ImportItem('Scan ${DateTime.now().millisecondsSinceEpoch}',category,await document.save());
    }finally{
      for(final file in files){
        if(await file.exists())await file.delete();
      }
    }
    await send();
  }

  Future<void> login()async{
    if(password.text.length<12)throw const Problem('Mot de passe de 12 caractères minimum.');
    api?.close();
    api=VaultApi(serverOrigin(host.text));
    await api!.call(register?'auth/register':'auth/login',data:{
      'email':email.text.trim(),'password':password.text,'otp':otp.text.trim(),'sms':sms.text.trim()});
    password.clear();otp.clear();sms.clear();register=false;
    await refresh();
  }

  Future<void> send()async{
    await api!.call('upload',upload:pending!);
    pending=null;
    notify('Document importé.');
    await refresh();
  }

  Future<void> pick(bool camera)async{
    late String name;
    late Uint8List bytes;
    if(camera){
      final photo=await ImagePicker().pickImage(source:ImageSource.camera,
        maxWidth:1800,maxHeight:2400,imageQuality:82,requestFullMetadata:false);
      if(photo==null)return;
      name='Justificatif ${DateTime.now().millisecondsSinceEpoch}';
      if(await photo.length()>maxBytes)throw const Problem('Photo supérieure à 15 Mo.');
      bytes=await photo.readAsBytes();
    }else{
      final result=await FilePicker.platform.pickFiles(type:FileType.custom,
        allowedExtensions:['png','jpg','jpeg','pdf'],withData:false);
      if(result==null)return;
      final file=result.files.single;
      if(file.size>maxBytes||file.path==null)throw const Problem('Fichier inaccessible ou supérieur à 15 Mo.');
      name=file.name.replaceFirst(RegExp(r'\.[^.]+$'),'');
      bytes=await File(file.path!).readAsBytes();
    }
    pending=ImportItem(name,category,bytes);
    await send();
  }

  Future<void> copy(String value)async{
    await Clipboard.setData(ClipboardData(text:value));
    notify('Copié. Gardez cette information confidentielle.');
  }

  Future<void> document(Json d)async{
    final action=await showModalBottomSheet<String>(context:context,showDragHandle:true,
      builder:(ctx)=>SafeArea(child:ListView(shrinkWrap:true,children:[
        ListTile(title:Text(d['name']),subtitle:Text('${d["source"]} · ${d["cat"]}')),
        for(final item in <String,String>{
          'offline':'Conserver une copie chiffrée hors ligne',
          'save':'Enregistrer une copie non chiffrée',
          'favorite':d['favorite']==1?'Retirer des favoris':'Ajouter aux favoris',
          if(d['delivery']!=null&&d['ack']==0)'ack':'Confirmer la réception',
          'share':'Copier un lien à usage unique (24 h)',
          'trash':'Déplacer dans la corbeille',
        }.entries)ListTile(title:Text(item.value),onTap:()=>Navigator.pop(ctx,item.key)),
      ])));
    if(action==null)return;
    await run(()async{
      final id=d['id'];
      if(action=='offline'){await offline(d);return;}
      if(action=='save'){
        final bytes=await api!.call('file/$id',binary:true) as Uint8List;
        await FilePicker.platform.saveFile(fileName:'${d["name"]}.${d["ext"]}',bytes:bytes);
        return;
      }
      final result=await api!.call('doc/$id/$action',data:action=='share'?{'days':1}:{});
      if(action=='share')await copy('${api!.origin.origin}/#$result');
      await refresh();
    });
  }

  Widget access()=>Center(child:SingleChildScrollView(padding:const EdgeInsets.all(24),
    child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:480),child:Column(
      crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        const Icon(Icons.shield_outlined,size:58,color:Color(0xff087868)),
        const Text('Docusave',textAlign:TextAlign.center,style:TextStyle(fontSize:32,fontWeight:FontWeight.w800)),
        const Text('Mon coffre documentaire',textAlign:TextAlign.center),
        const SizedBox(height:28),
        TextField(controller:host,keyboardType:TextInputType.url,autocorrect:false,
          decoration:const InputDecoration(labelText:'Serveur HTTPS',hintText:'https://votre-serveur')),
        const Padding(padding:EdgeInsets.symmetric(vertical:10),child:Text('Vérifiez l’adresse fournie par votre organisation avant de saisir vos identifiants.')),
        TextField(controller:email,keyboardType:TextInputType.emailAddress,autocorrect:false,
          decoration:const InputDecoration(labelText:'E-mail ou téléphone international')),
        const SizedBox(height:12),
        TextField(controller:password,obscureText:true,decoration:const InputDecoration(labelText:'Mot de passe · 12 caractères minimum')),
        if(register)...[
          TextButton(onPressed:()=>run(requestSms),child:const Text('Recevoir un code SMS pour le téléphone')),
          TextField(controller:sms,keyboardType:TextInputType.number,decoration:const InputDecoration(labelText:'Code SMS si inscription par téléphone')),
        ],
        if(!register)...[
          const SizedBox(height:12),
          TextField(controller:otp,autocorrect:false,decoration:const InputDecoration(labelText:'Code MFA ou de secours si activé')),
        ],
        const SizedBox(height:18),
        FilledButton(onPressed:()=>run(login),child:Text(register?'Créer mon compte':'Se connecter')),
        if(!register)TextButton.icon(onPressed:()=>run(()=>offline()),icon:const Icon(Icons.lock_outline),label:const Text('Mes copies hors connexion')),
        TextButton(onPressed:()=>setState(()=>register=!register),child:Text(register?'J’ai un compte':'Créer un compte')),
      ]))));

  Widget collection(Json p)=>ListView(padding:const EdgeInsets.all(18),children:[
    OutlinedButton(onPressed:()=>run(()=>offline()),child:const Text('Mes copies hors connexion')),
    Text(p['email'],style:Theme.of(context).textTheme.titleLarge),
    const SizedBox(height:12),
    ListTile(tileColor:Colors.white,title:const Text('Mon code de réception'),
      subtitle:const Text('À transmettre uniquement à un expéditeur de confiance.'),
      trailing:const Icon(Icons.copy),onTap:()=>run(()=>copy(p['code']))),
    const SizedBox(height:22),
    Text('Collecte automatique',style:Theme.of(context).textTheme.titleLarge),
    const Text('Configurez les sources sur le site Docusave. Vous pouvez les suspendre ici.'),
    if((p['collectors'] as List).isEmpty)const ListTile(title:Text('Aucune source connectée')),
    for(final item in p['collectors']) SwitchListTile(
      title:Text(item['label']),subtitle:Text('${item["cat"]} · ${item["count"]} import(s)'),
      value:item['enabled']==1,onChanged:(value)=>run(()async{
        await api!.call('collectors/${item["id"]}/toggle',data:{'enabled':value});
        await refresh();
      })),
    const Divider(),
    const Text('Si un envoi est interrompu, gardez l’application ouverte pour réessayer. Déconnectez-vous sur un appareil partagé.'),
    TextButton(onPressed:()=>run(()async{
      try{await api!.call('logout',data:{});}finally{reset();}
    }),child:const Text('Déconnexion')),
  ]);

  Widget list(Json p){
    final docs=filterDocs((p['docs'] as List).cast<Json>(),search.text,tab);
    return RefreshIndicator(onRefresh:()=>run(refresh),child:ListView(
      physics:const AlwaysScrollableScrollPhysics(),padding:const EdgeInsets.all(16),children:[
        Container(padding:const EdgeInsets.all(18),decoration:BoxDecoration(
          color:const Color(0xffd5f5e9),borderRadius:BorderRadius.circular(20)),
          child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text(tab==0?'Mes documents':'Mes favoris',style:Theme.of(context).textTheme.headlineSmall),
            Text('${docs.length} document(s) · ${(p["used"]/1048576).toStringAsFixed(1)} Mo utilisés'),
            const SizedBox(height:12),
            LinearProgressIndicator(value:(p['used']/p['quota']).clamp(0.0,1.0).toDouble()),
          ])),
        const SizedBox(height:14),
        TextField(controller:search,onChanged:(_)=>setState((){}),
          decoration:const InputDecoration(prefixIcon:Icon(Icons.search),hintText:'Nom, catégorie, émetteur')),
        if(tab==0)...[
          DropdownButton<String>(value:category,isExpanded:true,
            items:[for(final cat in p['categories'])DropdownMenuItem<String>(value:cat,child:Text('Importer dans · $cat'))],
            onChanged:(v)=>setState(()=>category=v!)),
          if(pending==null)Wrap(spacing:8,children:[
            FilledButton.icon(onPressed:()=>run(scan),icon:const Icon(Icons.document_scanner),label:const Text('Scanner un PDF')),
            FilledButton.icon(onPressed:()=>run(()=>pick(false)),icon:const Icon(Icons.upload_file),label:const Text('Fichier')),
            OutlinedButton.icon(onPressed:()=>run(()=>pick(true)),icon:const Icon(Icons.camera_alt_outlined),label:const Text('Photo')),
          ])else Card(child:Column(children:[
            ListTile(title:Text(pending!.name),subtitle:const Text('Envoi en attente · conservé en mémoire pendant cette session.')),
            Wrap(children:[TextButton(onPressed:()=>run(send),child:const Text('Réessayer')),
              TextButton(onPressed:()=>setState(()=>pending=null),child:const Text('Abandonner'))])
          ])),
        ],
        const SizedBox(height:12),
        if(docs.isEmpty)const Center(child:Text('Aucun document à afficher')),
        for(final d in docs)Card(child:ListTile(
          leading:Icon(d['ext']=='pdf'?Icons.picture_as_pdf_outlined:Icons.image_outlined),
          title:Text(d['name'],maxLines:2,overflow:TextOverflow.ellipsis),
          subtitle:Text('${d["source"]} · ${d["cat"]} · ${(d["size"]/1024).ceil()} Ko'),
          trailing:Icon(d['favorite']==1?Icons.star:Icons.chevron_right),onTap:()=>document(d))),
      ]));
  }

  @override
  Widget build(BuildContext context){
    final p=profile;
    return Scaffold(
      appBar:p==null?null:AppBar(title:const Text('Docusave'),actions:[
        IconButton(onPressed:busy?null:()=>run(refresh),icon:const Icon(Icons.refresh),tooltip:'Actualiser')]),
      body:SafeArea(child:Column(children:[
        if(busy)const LinearProgressIndicator(),
        Expanded(child:AbsorbPointer(absorbing:busy,child:p==null?access():tab==2?collection(p):list(p))),
      ])),
      bottomNavigationBar:p==null?null:NavigationBar(selectedIndex:tab,
        onDestinationSelected:(i){if(!busy)setState(()=>tab=i);},destinations:const [
          NavigationDestination(icon:Icon(Icons.folder_outlined),label:'Coffre'),
          NavigationDestination(icon:Icon(Icons.star_outline),label:'Favoris'),
          NavigationDestination(icon:Icon(Icons.person_outline),label:'Compte'),
        ]),
    );
  }
}
