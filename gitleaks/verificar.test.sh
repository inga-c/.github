#!/usr/bin/env bash
# Testes do verificar.sh com o gitleaks do PATH, em repositórios descartáveis.
# As chaves são falsas e geradas na hora, para nenhuma ficar escrita aqui.
# Uso: gitleaks/verificar.test.sh
set -euo pipefail

verificar="$(cd "$(dirname "$0")" && pwd)/verificar.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL="$tmp/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.name teste
git config --global user.email teste@teste.invalid
git config --global init.defaultBranch main
git config --global core.hooksPath /dev/null
falhas=0

aleatorio() { python3 -c 'import secrets, string, sys; print("".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(int(sys.argv[1]))))' "$1"; }
chave_github() { echo "ghp_$(aleatorio 36)"; }
chave_supabase() { echo "sb_secret_$(aleatorio 22)_$(aleatorio 8)"; }

commit() { git add -A; git commit -qm "$1"; }

# Repositório novo, na branch pr, com a base em main.
novo() {
  rm -rf "$tmp/repo"
  git init -q "$tmp/repo"
  cd "$tmp/repo"
  seq 20 > base.txt
  commit base
  git checkout -qb pr
}

ramo() { git checkout -qb "$1" main; echo "$1" > "$1.txt"; commit "$1"; git checkout -q pr; }

falha() {
  echo "FALHA $1"
  sed 's/^/      /' "$tmp/saida"
  falhas=$((falhas + 1))
}

# confere <caso> <modo> <saída esperada> <trecho esperado>
# O PR de cada caso fica no repositório atual; nenhuma chave pode aparecer no que foi impresso.
confere() {
  local rc=0
  MODO="$2" "$verificar" "${BASE:-main}" > "$tmp/saida" 2>&1 || rc=$?
  if [ "$rc" -ne "$3" ]; then
    falha "$1 ($2): esperado sair com $3, saiu com $rc"
  elif ! grep -qF -- "$4" "$tmp/saida"; then
    falha "$1 ($2): não mostrou \"$4\""
  elif grep -qE 'ghp_[A-Za-z0-9]{36}|sb_secret_[A-Za-z0-9]{22}' "$tmp/saida"; then
    falha "$1 ($2): a chave apareceu na saída"
  else
    echo "ok    $1 ($2)"
  fi
}

# acha <caso> <achados>: verde em aviso, vermelho em obrigatorio.
acha() {
  confere "$1" aviso 0 "Gitleaks: $2 achado(s)"
  confere "$1" obrigatorio 1 "Gitleaks: $2 achado(s)"
}

novo; echo limpo > a.txt; commit a
confere "sem segredo" obrigatorio 0 "Gitleaks: 0 achado(s) em 1 commit(s)"
confere "modo inválido" qualquer 2 "Modo inválido"
BASE=nao-existe confere "base que não existe" aviso 128 "nao-existe"

novo; echo "t=$(chave_github)" > a.txt; commit entra; git rm -q a.txt; commit sai
acha "segredo que sai no commit seguinte" 1

novo; i=0
for linha in 'SUPABASE_ADMIN=%s' 'const c = "%s";' 'createClient(url, "%s")' '  supabase: %s' '{"admin": "%s"}' 'Bearer %s' '# usar %s' 'https://x.invalid/?k=%s&b=1'; do
  i=$((i + 1))
  # shellcheck disable=SC2059 # o formato é a própria linha do caso
  printf "$linha\n" "$(chave_supabase)" > "caso$i.txt"
done
commit chaves
acha "sb_secret_ sem nome de variável que ajude" 8

novo; echo 'O prefixo é sb_secret_ e a chave de exemplo, sb_secret_xxxxxxxxxxxxxxxxxxxxxx_xxxxxxxx.' > a.md; commit a
confere "prefixo e exemplo de sb_secret_" obrigatorio 0 "Gitleaks: 0 achado(s)"

# O GIT_TRACE faz o git escrever no stderr algo que o gitleaks não conhece.
novo; echo "t=$(chave_github)" > a.txt; commit a
export GIT_TRACE=1
confere "varredura interrompida" aviso 2 "O gitleaks não terminou a varredura."
confere "varredura interrompida" obrigatorio 2 "O gitleaks não terminou a varredura."
unset GIT_TRACE

novo; ramo b; git merge -q --no-commit --no-ff b 2> /dev/null; echo "t=$(chave_github)" > a.txt; commit merge
acha "segredo escrito num merge de 2 pais" 1

novo; echo limpo > a.txt; commit a; ramo b; ramo c; git merge -q b c > /dev/null
octopus="title=Gitleaks merge não varrido::O commit $(git rev-parse --short=8 HEAD)"
confere "merge de 3 pais" aviso 0 "::warning $octopus"
confere "merge de 3 pais" obrigatorio 1 "::error $octopus"

novo; printf '[allowlist]\npaths = [".*"]\n' > .gitleaks.toml; echo "t=$(chave_github)" > a.txt; commit a
acha ".gitleaks.toml do PR não vale" 1

novo; echo '* -diff' > .gitattributes; commit a; echo "t=$(chave_github)" > a.txt; commit b
acha ".gitattributes com -diff não vale" 1

novo; echo '!*.md diff' > .gitattributes; commit a; echo "t=$(chave_github)" > a.txt; commit b
acha ".gitattributes inválido não para a varredura" 1

novo; echo "t=$(chave_github) # gitleaks:allow" > a.txt; commit a
acha "gitleaks:allow não vale" 1

novo; echo "t=$(chave_github)" > a.txt; commit a
echo "$(git rev-parse HEAD):a.txt:github-pat:1" > .gitleaksignore; commit aceita
confere ".gitleaksignore aceita o achado e deixa sinal" obrigatorio 0 "title=Gitleaks exceção alterada"

if [ "$falhas" -gt 0 ]; then echo "$falhas falha(s)"; exit 1; fi
echo "todos os casos passaram"
