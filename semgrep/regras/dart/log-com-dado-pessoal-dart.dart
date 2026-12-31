void exemplos(Cliente client, String telefone, String email) {
  // ruleid: log-com-dado-pessoal-dart
  debugPrint('falhou para $telefone');

  // ruleid: log-com-dado-pessoal-dart
  debugPrint('falhou para ${client.phone}');

  // ruleid: log-com-dado-pessoal-dart
  developer.log('entrou: $email', name: 'auth');

  // ruleid: log-com-dado-pessoal-dart
  print(client.phone);

  // ruleid: log-com-dado-pessoal-dart
  log('telefone ' + clientPhone);

  // ruleid: log-com-dado-pessoal-dart
  debugPrint(
    'falhou para $telefone',
  );

  // ok: log-com-dado-pessoal-dart
  debugPrint('telefone inválido');

  // ok: log-com-dado-pessoal-dart
  debugPrint('falhou para ${client.id}');

  // ok: log-com-dado-pessoal-dart
  debugPrint('$phoneError');

  // ok: log-com-dado-pessoal-dart
  debugPrint('tamanho ${telefone.length}');

  // ok: log-com-dado-pessoal-dart
  events.log(LoginStarted(email));

  // ok: log-com-dado-pessoal-dart
  salvar(telefone);
}
