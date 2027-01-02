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
  echo '{"results": [], "errors": []}' > "$saida/segredos.json"
fi

# A mensagem do p/secrets não é usada: uma das regras dele põe o valor do segredo no texto.
jq -s '
  def achados(mensagem): .results[] | {regra: (.check_id | split(".") | last), arquivo: .path, linha: .start.line, mensagem: mensagem};
  [(.[0] | achados(.extra.message)),
   (.[1] | achados("Possível segredo. Se for real, troque a chave: apagar a linha não a tira do histórico."))] | unique
' "$saida/proprias.json" "$saida/segredos.json" > "$saida/achados.json"

# Arquivo que o Semgrep não analisou, todo ou em parte. Vai só o tipo do erro, porque a mensagem
# cita o código. Erro do p/secrets nunca reprova: as regras mudam no registro, sem passar por aqui,
# e ele tropeça em YAML válido.
jq -s '
  def erros: [.errors[] | {arquivo: .path, tipo: (.type | if type == "array" then .[0] else . end)}] | unique_by(.arquivo);
  (.[0] | erros) as $proprias
  | {proprias: $proprias, segredos: [.[1] | erros[] | select(.arquivo as $a | all($proprias[]; .arquivo != $a))]}
' "$saida/proprias.json" "$saida/segredos.json" > "$saida/erros.json"

# Antes dos achados, porque o GitHub mostra só 10 avisos por passo.
git diff --name-only --no-renames "$base" HEAD -- ':(glob)**/.semgrepignore' | jq -rR '
  def campo: gsub("%"; "%25") | gsub(":"; "%3A") | gsub(","; "%2C");
  "::warning file=\(campo),title=Semgrep exceção alterada::Este PR muda o que o Semgrep deixa de analisar. Confira se é esperado."'

jq -r --arg nivel "$nivel" --slurpfile erros "$saida/erros.json" '
  def dado: gsub("%"; "%25") | gsub("\r"; "%0D") | gsub("\n"; "%0A");
  def campo: dado | gsub(":"; "%3A") | gsub(","; "%2C");
  def erro(nivel; conjunto): "::\(nivel) file=\(.arquivo // "" | campo),title=Semgrep análise incompleta::Este arquivo, ou parte dele, não foi analisado com \(conjunto) (\(.tipo | dado)).";
  (.[] | "::\($nivel) file=\(.arquivo | campo),line=\(.linha),title=Semgrep \(.regra | campo)::\(.mensagem | dado)"),
  ($erros[0].proprias[] | erro($nivel; "as regras próprias")),
  ($erros[0].segredos[] | erro("warning"; "o p/secrets"))
' "$saida/achados.json"

total="$(jq length "$saida/achados.json")"
incompletos="$(jq '.proprias | length' "$saida/erros.json")"
echo "Semgrep: $total achado(s) novo(s), $incompletos arquivo(s) sem análise completa, modo $modo."
[ "$modo" = aviso ] || [ "$((total + incompletos))" -eq 0 ]
