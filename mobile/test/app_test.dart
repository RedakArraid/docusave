import 'dart:convert';
import 'dart:typed_data';
import 'package:secupapper/client.dart';
import 'package:secupapper/main.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('HTTPS uniquement, sans identifiant ni chemin', () {
    expect(serverOrigin('https://coffre.example.org/').host, 'coffre.example.org');
    for (final value in ['http://example.org', 'https://a@b.c', 'https://example.org/fake', '']) {
      expect(() => serverOrigin(value), throwsA(isA<Problem>()));
    }
  });

  test('Métadonnées françaises et limite de taille 25 Mo', () {
    final item = ImportItem('Électricité', 'Factures', Uint8List(20));
    expect(jsonDecode(Uri.decodeComponent(item.header))['name'], 'Électricité');
    expect(() => ImportItem('X', 'Paie', Uint8List(0)), throwsA(isA<Problem>()));
    expect(() => ImportItem('X', 'Paie', Uint8List(maxBytes + 1)), throwsA(isA<Problem>()));
  });

  test('Stockage sécurisé injectable des tokens V2', () async {
    final store = MemoryTokenStore();
    final api = VaultApi(serverOrigin('https://coffre.example.org'), tokenStore: store);
    await api.saveTokens('access-1', 'refresh-1');
    expect(api.hasSession, isTrue);
    await api.clearTokens();
    expect(api.hasSession, isFalse);
    api.close();
  });

  test('Recherche hors réseau dans la liste V2 chargée', () {
    final docs = <Json>[
      {'name': 'Avril', 'source': 'Abidjan', 'folder_name': 'Paie', 'favorite': true},
      {'name': 'Mai', 'source': 'Dakar', 'folder_name': 'Factures', 'favorite': false},
    ];
    expect(filterDocs(docs, 'ABIDJAN', 0).length, 1);
    expect(filterDocs(docs, 'Mai', 1), isEmpty);
  });

  testWidgets('Création de compte en français', (tester) async {
    await tester.pumpWidget(const Secupapper());
    await tester.pumpAndSettle();
    expect(find.text('Se connecter'), findsOneWidget);
    await tester.ensureVisible(find.text('Créer un compte'));
    await tester.tap(find.text('Créer un compte'));
    await tester.pumpAndSettle();
    expect(find.text('Créer mon compte'), findsOneWidget);
  });
}
