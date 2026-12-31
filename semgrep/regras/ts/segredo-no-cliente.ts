import { createClient } from "@supabase/supabase-js";

// ruleid: segredo-no-cliente
const chave = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY;

// ruleid: segredo-no-cliente
const integracao = import.meta.env.VITE_INTEGRATION_SECRET;

// ruleid: segredo-no-cliente
const doServidor = process.env.SUPABASE_SERVICE_ROLE_KEY;

// ruleid: segredo-no-cliente
const porIndice = import.meta.env["VITE_SERVICE_ROLE_KEY"];

// ruleid: segredo-no-cliente
const admin = createClient(url, serviceRoleKey);

// ruleid: segredo-no-cliente
const opcoes = { role: "service_role" };

// ruleid: segredo-no-cliente
const novaChave = "sb_secret_exemplo";

// ruleid: segredo-no-cliente
const assinatura = conta.privateKey;

// ruleid: segredo-no-cliente
const pem = "-----BEGIN PRIVATE KEY-----";

// ok: segredo-no-cliente
const publica = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// ok: segredo-no-cliente
const anonima = createClient(url, anonKey);

// A service_role fica só nas edge functions.
// ok: segredo-no-cliente
const papel = { role: "authenticated" };
