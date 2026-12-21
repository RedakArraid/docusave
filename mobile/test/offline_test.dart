import 'dart:typed_data';
import 'package:cryptography/cryptography.dart';
import 'package:secupapper/offline.dart';
import 'package:flutter_test/flutter_test.dart';

void main(){
  test('Copie locale liée au document et à la clé',()async{
    final key=await algorithm.newSecretKey();
    final bytes=Uint8List.fromList([12,34,56]);
    final sealed=await sealOffline(key,'a',bytes);
    expect(await readOffline(key,'a',sealed),bytes);
    await expectLater(readOffline(key,'b',sealed),throwsA(isA<SecretBoxAuthenticationError>()));
    sealed[12]^=1;
    await expectLater(readOffline(key,'a',sealed),throwsA(isA<SecretBoxAuthenticationError>()));
  });
}
