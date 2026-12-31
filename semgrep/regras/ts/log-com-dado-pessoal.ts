// ruleid: log-com-dado-pessoal
console.log(telefone);

// ruleid: log-com-dado-pessoal
console.error(`[complete-profile] falhou para ${clientPhone}`);

// ruleid: log-com-dado-pessoal
console.warn("cliente", booking.client.phone);

// ruleid: log-com-dado-pessoal
console.info("telefone: " + dados.telefone);

// ruleid: log-com-dado-pessoal
console.log(o["phone"]);

// ruleid: log-com-dado-pessoal
console.log({ id, email });

// ruleid: log-com-dado-pessoal
console.error("falhou", { contato: perfil.full_name });

// ruleid: log-com-dado-pessoal
console.log(user);

// ruleid: log-com-dado-pessoal
console.log(JSON.stringify(session));

// ruleid: log-com-dado-pessoal
console.log("entrou", user?.name);

// ruleid: log-com-dado-pessoal
console.log(user.user_metadata);

// ok: log-com-dado-pessoal
console.log(user.id);

// ok: log-com-dado-pessoal
console.error("telefone inválido", { code: "INVALID_PHONE" });

// ok: log-com-dado-pessoal
console.error(`[complete-profile] ${error instanceof Error ? error.message : "erro desconhecido"}`);

// ok: log-com-dado-pessoal
console.log("tem telefone", Boolean(phone), phone.length);

// ok: log-com-dado-pessoal
console.log(mascararTelefone(telefone));

// ok: log-com-dado-pessoal
console.log(mascarar(cpf), mascararEmail(email), !phone, typeof email, user?.id);

// ok: log-com-dado-pessoal
console.warn(phoneError, hasPhone);

// ok: log-com-dado-pessoal
salvar(telefone);
