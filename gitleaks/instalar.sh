#!/usr/bin/env bash
# Baixa o gitleaks para Linux x64, na versão fixada aqui, e confere o checksum.
# Uso: gitleaks/instalar.sh <pasta>
set -euo pipefail

versao=8.30.1
sha256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb

pacote="$(mktemp)"
trap 'rm -f "$pacote"' EXIT
curl -fsSL --retry 3 -o "$pacote" \
  "https://github.com/gitleaks/gitleaks/releases/download/v${versao}/gitleaks_${versao}_linux_x64.tar.gz"
echo "$sha256  $pacote" | sha256sum -c -
tar -xzf "$pacote" -C "$1" gitleaks
