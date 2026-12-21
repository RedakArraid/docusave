import 'dart:convert';
import 'dart:typed_data';
import 'package:docusave/client.dart';
import 'package:docusave/main.dart';
import 'package:flutter_test/flutter_test.dart';

void main(){
  test('HTTPS uniquement, sans identifiant ni chemin',(){
    expect(serverOrigin('https://coffre.example.org/').host,'coffre.example.org');
    for(final value in ['http://example.org','https://a@b.c','https://example.org/fake','']){
      expect(()=>serverOrigin(value),throwsA(isA<Problem>()));
    }
  });
  test('Métadonnées françaises et limite de taille',(){
    final item=ImportItem('Électricité','Factures',Uint8List(20));
    expect(jsonDecode(Uri.decodeComponent(item.header))['name'],'Électricité');
    expect(()=>ImportItem('X','Paie',Uint8List(0)),throwsA(isA<Problem>()));
    expect(()=>ImportItem('X','Paie',Uint8List(maxBytes+1)),throwsA(isA<Problem>()));
  });
  test('Recherche hors réseau dans la liste chargée',(){
    final docs=<Json>[{'name':'Avril','source':'Abidjan','favorite':1},{'name':'Mai','favorite':0}];
    expect(filterDocs(docs,'ABIDJAN',0).length,1);
    expect(filterDocs(docs,'Mai',1),isEmpty);
  });
  testWidgets('Création de compte en français',(tester)async{
    await tester.pumpWidget(const Docusave());
    await tester.pumpAndSettle();
    expect(find.text('Se connecter'),findsOneWidget);
    await tester.ensureVisible(find.text('Créer un compte'));
    await tester.tap(find.text('Créer un compte'));
    await tester.pumpAndSettle();
    expect(find.text('Créer mon compte'),findsOneWidget);
  });
}
