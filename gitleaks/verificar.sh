#!/usr/bin/env bash
# Procura segredos em cada commit do repositório atual desde a base, com o gitleaks do PATH.
# Uso: MODO=aviso|obrigatorio gitleaks/verificar.sh <base>
#
# As anotações levam regra, arquivo e linha, nunca o trecho: ele pode ter a própria chave.
set -euo pipefail

base="$1"
modo="${MODO:-aviso}"
config="$(cd "$(dirname "$0")" && pwd)/gitleaks.toml"
saida="$(mktemp -d)"
trap 'rm -rf "$saida"' EXIT

case "$modo" in
  aviso) nivel=warning ;;
  obrigatorio) nivel=error ;;
  *) echo "::error::Modo inválido: $modo (use aviso ou obrigatorio)"; exit 2 ;;
esac

# Com uma base que o git não resolve, o gitleaks varre 0 commits e sai com 0; aqui o
# script falha antes, para check que não rodou não passar por "nenhum achado".
commits="$(git rev-list --count "$base..HEAD")"

# O git log não mostra o diff de merge commits; com --remerge-diff aparece o que foi escrito
# no próprio merge (conflito resolvido, arquivo incluído), sem repetir o que veio da base.
#
# O PR não pode calar a varredura: --config ignora o .gitleaks.toml dele, a árvore vazia em
# GIT_ATTR_SOURCE ignora o .gitattributes (-diff esconde o arquivo do git log) e o comentário
# gitleaks:allow não vale. Exceção só pelo .gitleaksignore, anotado abaixo.
rc=0
GIT_ATTR_SOURCE="$(git hash-object -t tree /dev/null)" \
  gitleaks git --log-level debug --no-color --redact=100 --no-banner --exit-code 0 \
  --config "$config" --ignore-gitleaks-allow \
  --log-opts="--remerge-diff $base..HEAD" -f json -r "$saida/achados.json" . 2> "$saida/log" || rc=$?

# O gitleaks repete no log as linhas inválidas do .gitleaksignore, e o runner obedece a um
# ##[comando] em qualquer ponto da linha. Entre a trava e a liberação ele não obedece a nada, e o
# token aleatório impede o PR de liberar antes da hora.
trava="$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')"
echo "::stop-commands::$trava"
grep -av '^[^ ]* DBG ' "$saida/log" || true
printf '\n::%s::\n' "$trava"

# O gitleaks sai com 0 mesmo quando para no meio: diante de um aviso do git que não conhece, ou
# quando o git log morre sem dizer nada (falta de memória), o que ele só registra em debug.
# Só estas mensagens reprovam: outros avisos, como o de muitas renomeações, não param a varredura.
if [ "$rc" -ne 0 ] || grep -qE 'stderr is not empty|^[^ ]* DBG command aborted' "$saida/log"; then
  echo "::error::O gitleaks não terminou a varredura."
  exit 2
fi

# Antes dos achados, porque o GitHub mostra só 10 avisos por passo. Fora do if, para um erro do
# git derrubar o script.
excecao="$(git diff --name-only --diff-filter=d "$base...HEAD" -- .gitleaksignore)"
if [ -n "$excecao" ]; then
  echo "::warning file=.gitleaksignore,title=Gitleaks exceção alterada::Este PR muda os achados aceitos. Confira se cada linha nova tem motivo."
fi

jq -r --arg nivel "$nivel" '
  def campo: gsub("%"; "%25") | gsub("\r"; "%0D") | gsub("\n"; "%0A") | gsub(":"; "%3A") | gsub(","; "%2C");
  .[] | "::\($nivel) file=\(.File | campo),line=\(.StartLine),title=Gitleaks \(.RuleID | campo)::Possível segredo no commit \(.Commit[0:8]). Se for real, troque a chave: apagar a linha não a tira do histórico."
' "$saida/achados.json"

# O --remerge-diff só cobre merges de 2 pais. O que foi escrito num merge maior não é varrido,
# então ele conta como achado.
octopus="$(git rev-list --min-parents=3 "$base..HEAD")"
for commit in $octopus; do
  echo "::$nivel title=Gitleaks merge não varrido::O commit ${commit:0:8} é um merge de 3 ou mais pais, e o que foi escrito nele não é varrido. Refaça com merges de 2 pais."
done

total="$(jq length "$saida/achados.json")"
echo "Gitleaks: $total achado(s) em $commits commit(s) do PR, modo $modo."
[ "$modo" = aviso ] || { [ "$total" -eq 0 ] && [ -z "$octopus" ]; }
