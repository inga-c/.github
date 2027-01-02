#!/usr/bin/env bash
# Testes do verificar.sh com o Semgrep do PATH, em repositórios descartáveis.
# O p/secrets vem do registro e muda sem aviso; aqui uma regra local faz o papel dele.
# Uso: semgrep/verificar.test.sh
set -euo pipefail

verificar="$(cd "$(dirname "$0")" && pwd)/verificar.sh"
semgrep_real="$(command -v semgrep)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL="$tmp/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.name teste
git config --global user.email teste@teste.invalid
git config --global init.defaultBranch main
git config --global core.hooksPath /dev/null
falhas=0

# Como a secrets-in-config-file do p/secrets, a regra põe o valor encontrado na mensagem.
cat > "$tmp/secrets.yaml" <<'YAML'
rules:
  - id: segredo-em-config
    languages: [yaml]
    severity: ERROR
    message: "Segredo ($VALOR) no arquivo"
    pattern: "senha: $VALOR"
YAML
mkdir "$tmp/bin"
cat > "$tmp/bin/semgrep" <<SH
#!/usr/bin/env bash
args=()
for arg in "\$@"; do
  if [ "\$arg" = p/secrets ]; then
    [ -z "\${SEM_REGISTRO:-}" ] || exit 7
    arg="$tmp/secrets.yaml"
  fi
  args+=("\$arg")
done
exec "$semgrep_real" "\${args[@]}"
SH
chmod +x "$tmp/bin/semgrep"
export PATH="$tmp/bin:$PATH"

vazamento='console.log(phone);'

commit() { git add -A; git commit -qm "$1"; }

# Repositório novo, com um achado antigo na base.
novo() {
  rm -rf "$tmp/repo"
  git init -q "$tmp/repo"
  cd "$tmp/repo"
  mkdir src
  echo "$vazamento" > src/antigo.ts
  commit base
}

falha() {
  echo "FALHA $1"
  sed 's/^/      /' "$tmp/saida"
  falhas=$((falhas + 1))
}

# confere <caso> <modo> <saída esperada> <trecho esperado>...
# O último commit do repositório atual faz o papel do PR.
confere() {
  local caso="$1 ($2)" modo="$2" esperado="$3" rc=0 trecho
  shift 3
  MODO="$modo" "$verificar" HEAD~1 > "$tmp/saida" 2> "$tmp/erro" || rc=$?
  if [ "$rc" -ne "$esperado" ]; then
    falha "$caso: esperado sair com $esperado, saiu com $rc"
    return
  fi
  for trecho in "$@"; do
    if ! grep -qF -- "$trecho" "$tmp/saida"; then
      falha "$caso: não mostrou \"$trecho\""
      return
    fi
  done
  echo "ok    $caso"
}

# ordem <caso> <regex>...: na saída do último confere, cada linha vem depois da anterior.
ordem() {
  local caso="$1" anterior=0 linha regex
  shift
  for regex in "$@"; do
    linha="$(grep -nE -m1 -- "$regex" "$tmp/saida" | cut -d: -f1 || true)"
    if [ "${linha:-0}" -le "$anterior" ]; then
      falha "$caso: \"$regex\" não apareceu, ou apareceu fora de ordem"
      return
    fi
    anterior="$linha"
  done
  echo "ok    $caso"
}

novo; echo 'export const a = 1;' > src/a.ts; commit limpo
confere "PR limpo, achado antigo na base" obrigatorio 0 "Semgrep: 0 achado(s) novo(s), 0 arquivo(s) sem análise completa"
confere "modo inválido" qualquer 2 "Modo inválido"

novo; echo "$vazamento" > src/a.ts; commit vaza
confere "achado novo" aviso 0 "::warning file=src/a.ts,line=1,title=Semgrep log-com-dado-pessoal::" "Semgrep: 1 achado(s)"
confere "achado novo" obrigatorio 1 "::error file=src/a.ts,line=1,title=Semgrep log-com-dado-pessoal::"

novo; echo 'export const y = ((; {{' > src/a.ts; printf 'export const a = 1;\nfunction f( { \n%s\n' "$vazamento" > src/b.ts; commit quebrado
confere "arquivo que o Semgrep não lê" aviso 0 \
  "::warning file=src/a.ts,title=Semgrep análise incompleta::" "::warning file=src/b.ts,title=Semgrep análise incompleta::" "2 arquivo(s) sem análise completa"
confere "arquivo que o Semgrep não lê" obrigatorio 1 \
  "::error file=src/a.ts,title=Semgrep análise incompleta::" "::error file=src/b.ts,title=Semgrep análise incompleta::"

novo; printf 'a: [1\nb: }\n' > a.yaml; commit yaml
confere "arquivo que só o p/secrets não lê" obrigatorio 0 "::warning file=a.yaml,title=Semgrep análise incompleta::" "0 arquivo(s) sem análise completa"

novo; echo 'senha: valor-que-nao-pode-aparecer' > a.yaml; commit segredo
confere "achado do p/secrets" obrigatorio 1 "::error file=a.yaml,line=1,title=Semgrep segredo-em-config::Possível segredo."
if grep -q valor-que-nao-pode-aparecer "$tmp/saida" "$tmp/erro"; then falha "achado do p/secrets: o valor apareceu na saída"; fi
SEM_REGISTRO=1 confere "registro fora do ar" obrigatorio 0 "O conjunto p/secrets não rodou"

novo; mkdir pasta; echo '*.ts' > .semgrepignore; echo '*.ts' > pasta/.semgrepignore; commit ignora
confere ".semgrepignore deixa sinal" obrigatorio 0 \
  "::warning file=.semgrepignore,title=Semgrep exceção alterada::" "::warning file=pasta/.semgrepignore,title=Semgrep exceção alterada::"

# Sem o arquivo, o Semgrep volta à lista padrão dele, que pula tests/.
novo; : > .semgrepignore; commit ignore-vazio
git rm -q .semgrepignore; commit apaga
confere ".semgrepignore apagado deixa sinal" obrigatorio 0 "::warning file=.semgrepignore,title=Semgrep exceção alterada::"

novo; : > .semgrepignore; commit ignore-vazio
git mv .semgrepignore velho.txt; commit renomeia
confere ".semgrepignore renomeado deixa sinal" obrigatorio 0 "::warning file=.semgrepignore,title=Semgrep exceção alterada::"

# O GitHub mostra só 10 avisos por passo.
novo; : > .semgrepignore; echo "$vazamento" > src/a.ts; echo 'export const y = ((; {{' > src/b.ts; commit muda
confere "exceção alterada com achado" aviso 0 "Semgrep: 1 achado(s) novo(s), 1 arquivo(s) sem análise completa"
ordem "exceção alterada sai antes dos achados" 'title=Semgrep exceção alterada' 'title=Semgrep (log-com-dado-pessoal|análise incompleta)'

# O semgrep --test não olha os "paths" das regras; aqui eles são conferidos.
novo; mkdir -p src/__tests__ supabase/functions/f scripts lib test integration_test
for arquivo in src/a.ts src/a.test.ts src/a.test.tsx src/__tests__/a.ts supabase/functions/f/index.ts scripts/a.ts; do
  printf '%s\nconsole.info(import.meta.env.VITE_SECRET);\n' "$vazamento" > "$arquivo"
done
for arquivo in lib/a.dart lib/a.g.dart lib/a.freezed.dart test/a.dart integration_test/a.dart; do
  echo 'void f() { print(client.phone); }' > "$arquivo"
done
commit caminhos
confere "caminhos das regras" obrigatorio 1 "Semgrep: 4 achado(s) novo(s)" \
  "file=src/a.ts,line=1,title=Semgrep log-com-dado-pessoal::" \
  "file=src/a.ts,line=2,title=Semgrep segredo-no-cliente::" \
  "file=supabase/functions/f/index.ts,line=1,title=Semgrep log-com-dado-pessoal::" \
  "file=lib/a.dart,line=1,title=Semgrep log-com-dado-pessoal-dart::"

if [ "$falhas" -gt 0 ]; then echo "$falhas falha(s)"; exit 1; fi
echo "todos os casos passaram"
