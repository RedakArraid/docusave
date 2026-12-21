import 'dart:io';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';
import 'package:pdf/widgets.dart' as pdf;
import 'package:cunning_document_scanner/cunning_document_scanner.dart';
import 'client.dart';
import 'offline.dart';

void main() => runApp(const Secupapper());

class SecupapperMark extends StatelessWidget {
  const SecupapperMark({super.key, this.size = 64});
  final double size;

  @override
  Widget build(BuildContext context) => SizedBox(
        width: size,
        height: size,
        child: CustomPaint(painter: _SecupapperMarkPainter()),
      );
}

class _SecupapperMarkPainter extends CustomPainter {
  static const _blade = [
    Offset(32.55, 16.08),
    Offset(50, 6),
    Offset(67.45, 16.08),
    Offset(67.45, 36.23),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final scale = size.width / 100.0;
    final center = Offset(50 * scale, 50 * scale);
    final indigo = Paint()..color = const Color(0xff4338ca);
    final teal = Paint()..color = const Color(0xff0f766e);

    final path = Path()..moveTo(_blade[0].dx * scale, _blade[0].dy * scale);
    for (final pt in _blade.skip(1)) {
      path.lineTo(pt.dx * scale, pt.dy * scale);
    }
    path.close();

    for (var k = 0; k < 6; k++) {
      canvas.save();
      canvas.translate(center.dx, center.dy);
      canvas.rotate(k * math.pi / 3);
      canvas.translate(-center.dx, -center.dy);
      canvas.drawPath(path, k.isEven ? indigo : teal);
      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class Secupapper extends StatelessWidget {
  const Secupapper({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Secupapper',
        debugShowCheckedModeBanner: false,
        locale: const Locale('fr'),
        supportedLocales: const [Locale('fr')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        theme: ThemeData(
          useMaterial3: true,
          colorSchemeSeed: const Color(0xff007564),
          scaffoldBackgroundColor: const Color(0xfff5f8fa),
          inputDecorationTheme: const InputDecorationTheme(
            filled: true,
            fillColor: Colors.white,
            border: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(14))),
          ),
        ),
        home: const Vault(),
      );
}

class Vault extends StatefulWidget {
  const Vault({super.key});
  @override
  State<Vault> createState() => _VaultState();
}

class _VaultState extends State<Vault> {
  final host = TextEditingController(text: const String.fromEnvironment('SECUPAPPER_URL'));
  final email = TextEditingController(), password = TextEditingController(), otp = TextEditingController();
  final search = TextEditingController();
  VaultApi? api;
  Json? me;
  List<Json> docs = [];
  List<Json> folders = [];
  List<Json> collectors = [];
  ImportItem? pending;
  bool busy = false, register = false;
  int tab = 0;
  String? selectedFolderId;
  String marketCode = 'CI';

  @override
  void dispose() {
    api?.close();
    for (final c in [host, email, password, otp, search]) {
      c.dispose();
    }
    super.dispose();
  }

  void notify(String text) {
    if (mounted) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(text)));
    }
  }

  Future<void> reset() async {
    await api?.clearTokens();
    api?.close();
    api = null;
    pending = null;
    me = null;
    docs = [];
    folders = [];
    collectors = [];
    tab = 0;
    register = false;
    password.clear();
    otp.clear();
    search.clear();
  }

  Future<void> run(Future<void> Function() task) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      await task();
    } on Problem catch (e) {
      if (e.code == 401) await reset();
      if (e.code == 409 && pending != null) pending = null;
      notify(e.message);
    } on PlatformException {
      notify('Accès au fichier ou à la caméra indisponible.');
    } catch (_) {
      notify('Opération interrompue. Vérifiez le réseau et votre serveur.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> refresh() async {
    final user = await api!.call('auth/me') as Json;
    final folderRes = await api!.call('folders') as List<dynamic>;
    final docsRes = await api!.call('documents?page_size=100') as Json;
    final colRes = await api!.call('collectors') as List<dynamic>;
    me = user;
    folders = folderRes.cast<Json>();
    docs = (docsRes['items'] as List).cast<Json>();
    collectors = colRes.cast<Json>();
    if (selectedFolderId == null && folders.isNotEmpty) {
      selectedFolderId = folders.first['id'] as String?;
    }
  }

  Future<void> offline([Json? doc]) async {
    final origin = serverOrigin(host.text);
    final identifier = me?['email'] as String? ?? email.text.trim();
    if (identifier.isEmpty) throw const Problem('Saisissez votre identifiant et votre serveur.');
    final phrase = await askPhrase(context);
    if (phrase == null || !mounted) return;
    final vault = await OfflineVault.unlock(origin, identifier, phrase, create: doc != null);
    if (doc != null) {
      final bytes = await api!.call('documents/${doc["id"]}/download', binary: true) as Uint8List;
      await vault.save(doc, bytes);
      notify('Copie chiffrée enregistrée sur cet appareil.');
    } else if (mounted) {
      await Navigator.push(context, MaterialPageRoute<void>(builder: (_) => OfflineScreen(vault)));
    }
  }

  Future<void> scan() async {
    final result = await CunningDocumentScanner.scanDocuments(noOfPages: 5);
    if (result == null || result.images.isEmpty) return;
    final document = pdf.Document();
    final files = result.images.map((path) => File(path)).toList();
    try {
      if (result.discardedPages > 0 || files.length > 5) throw const Problem('Cinq pages maximum par PDF.');
      var total = 0;
      for (final file in files) {
        total += await file.length();
        if (total > maxBytes) throw const Problem('Images trop volumineuses.');
        final image = pdf.MemoryImage(await file.readAsBytes());
        document.addPage(pdf.Page(build: (_) => pdf.Center(child: pdf.Image(image, fit: pdf.BoxFit.contain))));
      }
      pending = ImportItem('Scan ${DateTime.now().millisecondsSinceEpoch}', 'Scan', await document.save(), folderId: selectedFolderId);
    } finally {
      for (final file in files) {
        if (await file.exists()) await file.delete();
      }
    }
    await send();
  }

  Future<void> login() async {
    if (password.text.length < 12) throw const Problem('Mot de passe de 12 caractères minimum.');
    api?.close();
    api = VaultApi(serverOrigin(host.text));
    final res = await api!.call(
      register ? 'auth/register' : 'auth/login',
      data: {
        'email': email.text.trim(),
        'password': password.text,
        if (!register) 'otp': otp.text.trim(),
        if (register) 'market_code': marketCode,
        'client_kind': 'mobile',
      },
    ) as Json;
    await api!.saveTokens(res['access_token'] as String, res['refresh_token'] as String);
    password.clear();
    otp.clear();
    register = false;
    await refresh();
  }

  Future<void> send() async {
    await api!.uploadResumable(pending!);
    pending = null;
    notify('Document envoyé en quarantaine pour chiffrement.');
    await refresh();
  }

  Future<void> pick(bool camera) async {
    late String name;
    late Uint8List bytes;
    if (camera) {
      final photo = await ImagePicker().pickImage(
        source: ImageSource.camera,
        maxWidth: 1800,
        maxHeight: 2400,
        imageQuality: 82,
        requestFullMetadata: false,
      );
      if (photo == null) return;
      name = 'Justificatif ${DateTime.now().millisecondsSinceEpoch}';
      bytes = await photo.readAsBytes();
    } else {
      final result = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['png', 'jpg', 'jpeg', 'pdf'],
        withData: false,
      );
      if (result == null) return;
      final file = result.files.single;
      if (file.size > maxBytes || file.path == null) throw const Problem('Fichier inaccessible ou supérieur à 25 Mo.');
      name = file.name.replaceFirst(RegExp(r'\.[^.]+$'), '');
      bytes = await File(file.path!).readAsBytes();
    }
    pending = ImportItem(name, 'Mobile', bytes, folderId: selectedFolderId);
    await send();
  }

  Future<void> copy(String value) async {
    await Clipboard.setData(ClipboardData(text: value));
    notify('Copié. Gardez cette information confidentielle.');
  }

  Future<void> document(Json d) async {
    final isFav = d['favorite'] == true;
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            ListTile(title: Text(d['name']), subtitle: Text('${d["source"]} · ${d["status"]}')),
            for (final item in <String, String>{
              'offline': 'Conserver une copie chiffrée hors ligne',
              'save': 'Enregistrer une copie non chiffrée',
              'favorite': isFav ? 'Retirer des favoris' : 'Ajouter aux favoris',
              'share': 'Copier un lien sécurisé (24 h)',
              'trash': 'Déplacer dans la corbeille',
            }.entries)
              ListTile(title: Text(item.value), onTap: () => Navigator.pop(ctx, item.key)),
          ],
        ),
      ),
    );
    if (action == null) return;
    await run(() async {
      final id = d['id'];
      if (action == 'offline') {
        await offline(d);
        return;
      }
      if (action == 'save') {
        final bytes = await api!.call('documents/$id/download', binary: true) as Uint8List;
        await FilePicker.platform.saveFile(fileName: '${d["name"]}.${d["ext"]}', bytes: bytes);
        return;
      }
      if (action == 'favorite') {
        await api!.call('documents/$id', method: 'PATCH', data: {'favorite': !isFav});
      } else if (action == 'share') {
        final res = await api!.call('shares', data: {'document_id': id, 'expires_days': 1, 'max_downloads': 1}) as Json;
        await copy('${api!.origin.origin}${res["url_path"]}');
      } else if (action == 'trash') {
        await api!.call('documents/$id/trash', data: {});
      }
      await refresh();
    });
  }

  Widget access() => Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Center(child: SecupapperMark(size: 64)),
                const SizedBox(height: 12),
                const Text('Secupapper', textAlign: TextAlign.center, style: TextStyle(fontSize: 32, fontWeight: FontWeight.w800)),
                const Text('Coffre-fort documentaire chiffré', textAlign: TextAlign.center),
                const SizedBox(height: 28),
                TextField(
                  controller: host,
                  keyboardType: TextInputType.url,
                  autocorrect: false,
                  decoration: const InputDecoration(labelText: 'Serveur HTTPS', hintText: 'https://votre-serveur'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: email,
                  keyboardType: TextInputType.emailAddress,
                  autocorrect: false,
                  decoration: const InputDecoration(labelText: 'Adresse e-mail'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: password,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'Mot de passe · 12 caractères minimum'),
                ),
                if (register) ...[
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    value: marketCode,
                    decoration: const InputDecoration(labelText: 'Pays'),
                    items: const [
                      DropdownMenuItem(value: 'CI', child: Text('Côte d’Ivoire (XOF)')),
                      DropdownMenuItem(value: 'SN', child: Text('Sénégal (XOF)')),
                      DropdownMenuItem(value: 'FR', child: Text('France / Europe (EUR)')),
                    ],
                    onChanged: (v) => setState(() => marketCode = v ?? 'CI'),
                  ),
                ],
                if (!register) ...[
                  const SizedBox(height: 12),
                  TextField(
                    controller: otp,
                    autocorrect: false,
                    decoration: const InputDecoration(labelText: 'Code TOTP ou de secours (si activé)'),
                  ),
                ],
                const SizedBox(height: 18),
                FilledButton(onPressed: () => run(login), child: Text(register ? 'Créer mon compte' : 'Se connecter')),
                if (!register)
                  TextButton.icon(
                    onPressed: () => run(() => offline()),
                    icon: const Icon(Icons.lock_outline),
                    label: const Text('Mes copies hors connexion'),
                  ),
                TextButton(
                  onPressed: () => setState(() => register = !register),
                  child: Text(register ? 'J’ai un compte' : 'Créer un compte'),
                ),
              ],
            ),
          ),
        ),
      );

  Widget account(Json user) => ListView(
        padding: const EdgeInsets.all(18),
        children: [
          OutlinedButton(onPressed: () => run(() => offline()), child: const Text('Mes copies hors connexion')),
          const SizedBox(height: 12),
          Text(user['email'] as String, style: Theme.of(context).textTheme.titleLarge),
          Text('Offre : ${user["plan"]} · Pays : ${user["market_code"]}'),
          const SizedBox(height: 12),
          ListTile(
            tileColor: Colors.white,
            title: const Text('Mon code de réception'),
            subtitle: const Text('À transmettre uniquement à un expéditeur de confiance.'),
            trailing: const Icon(Icons.copy),
            onTap: () => run(() => copy(user['reception_code'] as String)),
          ),
          const SizedBox(height: 20),
          Text('Collecte automatique', style: Theme.of(context).textTheme.titleLarge),
          if (collectors.isEmpty) const ListTile(title: Text('Aucune source connectée')),
          for (final item in collectors)
            SwitchListTile(
              title: Text(item['label'] as String),
              subtitle: Text('${item["folder_name"] ?? "—"} · ${item["received_count"]} reçu(s)'),
              value: item['enabled'] == true,
              onChanged: (value) => run(() async {
                await api!.call('collectors/${item["id"]}', method: 'PATCH', data: {'enabled': value});
                await refresh();
              }),
            ),
          const Divider(),
          TextButton(
            onPressed: () => run(() async {
              try {
                await api!.call('auth/logout', data: {});
              } finally {
                await reset();
              }
            }),
            child: const Text('Déconnexion'),
          ),
        ],
      );

  Widget list(Json user) {
    final visible = filterDocs(docs, search.text, tab);
    final usedMb = ((user['used_bytes'] as int) / 1048576).toStringAsFixed(1);
    final quota = (user['quota_bytes'] as int).clamp(1, 1 << 40);
    return RefreshIndicator(
      onRefresh: () => run(refresh),
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        children: [
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(color: const Color(0xffd5f5e9), borderRadius: BorderRadius.circular(20)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(tab == 0 ? 'Mes documents' : 'Mes favoris', style: Theme.of(context).textTheme.headlineSmall),
                Text('${visible.length} document(s) · $usedMb Mo utilisés'),
                const SizedBox(height: 12),
                LinearProgressIndicator(value: ((user['used_bytes'] as int) / quota).clamp(0.0, 1.0)),
              ],
            ),
          ),
          const SizedBox(height: 14),
          TextField(
            controller: search,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Nom, dossier, source'),
          ),
          if (tab == 0) ...[
            if (folders.isNotEmpty)
              DropdownButton<String>(
                value: selectedFolderId,
                isExpanded: true,
                items: [
                  for (final f in folders)
                    DropdownMenuItem<String>(value: f['id'] as String, child: Text('Importer dans · ${f["name"]}')),
                ],
                onChanged: (v) => setState(() => selectedFolderId = v),
              ),
            if (pending == null)
              Wrap(
                spacing: 8,
                children: [
                  FilledButton.icon(onPressed: () => run(scan), icon: const Icon(Icons.document_scanner), label: const Text('Scanner PDF')),
                  FilledButton.icon(onPressed: () => run(() => pick(false)), icon: const Icon(Icons.upload_file), label: const Text('Fichier')),
                  OutlinedButton.icon(onPressed: () => run(() => pick(true)), icon: const Icon(Icons.camera_alt_outlined), label: const Text('Photo')),
                ],
              )
            else
              Card(
                child: Column(
                  children: [
                    ListTile(title: Text(pending!.name), subtitle: const Text('Envoi résumable prêt à être relancé.')),
                    Wrap(
                      children: [
                        TextButton(onPressed: () => run(send), child: const Text('Réessayer')),
                        TextButton(onPressed: () => setState(() => pending = null), child: const Text('Abandonner')),
                      ],
                    ),
                  ],
                ),
              ),
          ],
          const SizedBox(height: 12),
          if (visible.isEmpty) const Center(child: Text('Aucun document à afficher')),
          for (final d in visible)
            Card(
              child: ListTile(
                leading: Icon(d['ext'] == 'pdf' ? Icons.picture_as_pdf_outlined : Icons.image_outlined),
                title: Text(d['name'] as String, maxLines: 2, overflow: TextOverflow.ellipsis),
                subtitle: Text('${d["source"]} · ${d["status"]} · ${((d["size_bytes"] as int) / 1024).ceil()} Ko'),
                trailing: Icon(d['favorite'] == true ? Icons.star : Icons.chevron_right),
                onTap: () => document(d),
              ),
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final user = me;
    return Scaffold(
      appBar: user == null
          ? null
          : AppBar(
              title: const Text('Secupapper'),
              actions: [IconButton(onPressed: busy ? null : () => run(refresh), icon: const Icon(Icons.refresh), tooltip: 'Actualiser')],
            ),
      body: SafeArea(
        child: Column(
          children: [
            if (busy) const LinearProgressIndicator(),
            Expanded(child: AbsorbPointer(absorbing: busy, child: user == null ? access() : tab == 2 ? account(user) : list(user))),
          ],
        ),
      ),
      bottomNavigationBar: user == null
          ? null
          : NavigationBar(
              selectedIndex: tab,
              onDestinationSelected: (i) {
                if (!busy) setState(() => tab = i);
              },
              destinations: const [
                NavigationDestination(icon: Icon(Icons.folder_outlined), label: 'Coffre'),
                NavigationDestination(icon: Icon(Icons.star_outline), label: 'Favoris'),
                NavigationDestination(icon: Icon(Icons.person_outline), label: 'Compte'),
              ],
            ),
    );
  }
}
