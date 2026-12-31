#!/usr/bin/env bash
# O semgrep --test só avisa quando uma regra não tem caso de teste. Aqui isso é erro: toda regra
# precisa de um caso que ela pega (ruleid) e um que ela deixa passar (ok).
set -euo pipefail
cd "$(dirname "$0")/regras"

falhas=0
total=0
while IFS=: read -r arquivo id; do
  total=$((total + 1))
  for marca in ruleid ok; do
    if ! grep -rqE "// $marca: $id\$" --exclude='*.yaml' "$(dirname "$arquivo")"; then
      echo "::error::A regra $id não tem caso '$marca'."
      falhas=1
    fi
  done
done < <(grep -rE '^  - id: ' --include='*.yaml' . | sed 's/  - id: //')

[ "$total" -gt 0 ] || { echo "::error::Nenhuma regra encontrada."; exit 1; }
echo "$total regra(s) conferida(s)."
exit "$falhas"
