#!/usr/bin/env bash
# Roda o Semgrep no repositório atual e mostra só o que é novo desde a base.
# Uso: MODO=aviso|obrigatorio semgrep/verificar.sh <commit-base>
#
# As anotações levam regra, arquivo e linha, nunca o trecho: ele pode ter a própria chave.
set -euo pipefail

base="$1"
modo="${MODO:-aviso}"
regras="$(cd "$(dirname "$0")" && pwd)/regras"
saida="$(mktemp -d)"
trap 'rm -rf "$saida"' EXIT

case "$modo" in
  aviso) nivel=warning ;;
  obrigatorio) nivel=error ;;
  *) echo "::error::Modo inválido: $modo (use aviso ou obrigatorio)"; exit 2 ;;
esac

varrer() {
  semgrep scan --metrics=off --disable-version-check --json \
    --baseline-commit "$base" --config "$1" --output "$2" .
}

# Regra própria quebrada derruba o job até em modo aviso: sem isso, um check que não rodou
# passaria por "nenhum achado".
varrer "$regras" "$saida/proprias.json"

# O p/secrets vem do registro do Semgrep; registro fora do ar não pode parar o PR.
if ! varrer p/secrets "$saida/segredos.json"; then
  echo "::warning::O conjunto p/secrets não rodou; só as regras próprias foram verificadas."
  echo '{"results": []}' > "$saida/segredos.json"
fi

jq -s '[.[].results[] | {regra: (.check_id | split(".") | last), arquivo: .path, linha: .start.line, mensagem: .extra.message}] | unique' \
  "$saida/proprias.json" "$saida/segredos.json" > "$saida/achados.json"

jq -r --arg nivel "$nivel" '
  def dado: gsub("%"; "%25") | gsub("\r"; "%0D") | gsub("\n"; "%0A");
  def campo: dado | gsub(":"; "%3A") | gsub(","; "%2C");
  .[] | "::\($nivel) file=\(.arquivo | campo),line=\(.linha),title=Semgrep \(.regra | campo)::\(.mensagem | dado)"
' "$saida/achados.json"

total="$(jq length "$saida/achados.json")"
echo "Semgrep: $total achado(s) novo(s), modo $modo."
[ "$total" -eq 0 ] || [ "$modo" = aviso ]
