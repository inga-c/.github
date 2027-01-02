# .github

Repositório de padrões e convenções da IngaCode. Hoje ele guarda a convenção de commits ([Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/#specification)), usada por todos os repositórios da organização `inga-c`, o workflow de versão e CHANGELOG pelo release-please, o check de comentários e supressões, a análise de segurança e LGPD e a limpeza dos runners próprios.

| Arquivo | Para quê |
|---|---|
| `.github/workflows/commitlint.yml` | Workflow reutilizável que valida os commits e o título do PR |
| `.github/workflows/release-please.yml` | Workflow reutilizável que abre o PR de release e cria a tag, a GitHub Release e o CHANGELOG |
| `.github/workflows/comments-check.yml` | Workflow reutilizável que barra TODO sem issue e supressão sem motivo nas linhas novas do PR |
| `comments-check/check.py` | O check em si, em Python 3 sem dependências, com os testes em `comments-check/test_check.py` |
| `.github/workflows/semgrep.yml` | Workflow reutilizável que aponta segredo no cliente e dado pessoal em log no que o PR acrescenta |
| `.github/workflows/gitleaks.yml` | Workflow reutilizável que procura segredos em cada commit do PR |
| `semgrep/` | Regras próprias do Semgrep, cada uma com o arquivo de teste ao lado, e o script que o workflow roda |
| `gitleaks/` | Regras do gitleaks (as padrão mais as nossas), a versão fixada e o script que o workflow roda |
| `limpar-runner/` | Ação que limpa o que o job deixa num runner próprio, também quando ele falha ou é cancelado |
| `commitlint/commitlint.config.js` | Configuração base do commitlint (`@commitlint/config-conventional`), usada pelo workflow. O tamanho das linhas do rodapé só gera aviso, por causa do trailer `Co-authored-by` que o squash do GitHub cria |
| `hooks/commit-msg` | Hook local em shell, sem Node, que recusa a mensagem fora do padrão |
| `commit.template` | Template de mensagem para o editor do git |
| `CONTRIBUTING.md` | Texto padrão de contribuição; vale para os repositórios sem um próprio |

As versões saem por tag (`v1`, `v1.1.0`...). Os repositórios usam sempre a tag maior (`@v1`), que é movida a cada versão compatível.

## Como adotar num repositório

### 1. CI

Crie `.github/workflows/conventional-commits.yml`:

```yaml
name: Conventional Commits

on:
  pull_request:
    types: [opened, edited, synchronize, reopened]

jobs:
  conventional-commits:
    uses: inga-c/.github/.github/workflows/commitlint.yml@v1
```

O nome do job (`conventional-commits`) precisa ser esse, para os checks se chamarem `conventional-commits / commitlint` e `conventional-commits / pr-title` em todos os repositórios. São esses dois que a proteção da `main` exige. O repositório não precisa de Node nem de configuração do commitlint.

### 2. Hook local

Repositório com husky (Node):

```bash
curl -fsSL https://raw.githubusercontent.com/inga-c/.github/v1/hooks/commit-msg -o .husky/commit-msg
```

Repositório sem Node (Flutter, por exemplo): salve o hook em `.githooks/commit-msg` e aponte o git para essa pasta. O `core.hooksPath` vale por clone, então documente o comando no README do repositório.

```bash
mkdir -p .githooks
curl -fsSL https://raw.githubusercontent.com/inga-c/.github/v1/hooks/commit-msg -o .githooks/commit-msg
chmod +x .githooks/commit-msg
git config core.hooksPath .githooks
```

Nos dois casos, adicione ao `.gitattributes` uma linha para o hook manter fim de linha LF no Windows (`.husky/* text eol=lf` ou `.githooks/* text eol=lf`).

### 3. CONTRIBUTING

Sem `CONTRIBUTING.md` próprio, o repositório já mostra o deste. Com um próprio, copie a seção "Mensagens de commit" do `CONTRIBUTING.md` daqui.

## Limpeza dos runners próprios

O runner do GitHub é descartado no fim do job; o runner próprio não. Todo job com `runs-on: [self-hosted, ...]` usa a ação `limpar-runner` como **primeiro passo**, antes do checkout:

```yaml
steps:
  - uses: inga-c/.github/limpar-runner@v1
  - uses: actions/checkout@v4
```

A limpeza roda depois do fim de todos os outros passos, inclusive quando o job falha ou é cancelado. Se o runner cair no meio, o próximo job que usa a ação limpa o que ficou. Em runner do GitHub ela não faz nada, e uma falha dela vira aviso, sem derrubar o job.

O que sai a cada job:

- os processos iniciados pelos passos, inclusive os soltos em segundo plano;
- os arquivos que apareceram em `/tmp` durante o job;
- o conteúdo do checkout, menos o `.git`, que evita baixar o repositório de novo;
- no Docker isolado do runner (runner em container com `DOCKER_HOST` em `127.0.0.1`), containers, redes, volumes e imagens sem nome;
- o emulador Android que o job criou, quando o nome vai em `with: emulador:`. Use um nome que só o CI use: esse AVD é apagado também no início do job.

O que fica, com limite:

| Cache | Limite |
|---|---|
| `.gradle*` ao lado do checkout | 10 GB |
| `~/.gradle` | 8 GB |
| `~/.nuget/packages`, `~/.pub-cache` e a store do pnpm (também a do `pnpm/action-setup`) | 3 GB cada |
| `~/.npm` e navegadores do Playwright | 2 GB cada |
| `~/.dartServer` | 1 GB |
| Imagens do Docker isolado | 10 GB |
| Cache de build do Docker isolado | 4 GB |
| Versões de Flutter, Node, Java e outras instaladas pelo `setup-*` | 30 dias sem uso |

Cache que passa do limite em GB é apagado inteiro e volta a ser baixado uma vez; só o cache de build do Docker é reduzido até o limite.

O SDK do Android do container não tem limite: é ferramenta de build, não cache, e só cresce quando um projeto pede outra versão.

Fora de container, a máquina também é de uma pessoa ou de outros sistemas. Ali a ação só mexe na pasta do runner, nos processos do job e no emulador informado: os caches da pasta pessoal ficam como estão, e o `TMPDIR` do job passa a ser a pasta temporária do runner. No macOS, o `mktemp` sem argumentos ignora o `TMPDIR`, e o que ele criar não é apagado.

Use um runner só por máquina ou container: a ação encerra os processos de qualquer job que enxergar, inclusive os de um segundo runner no mesmo lugar.

O log do job mostra o disco, os temporários, os processos e o Docker no início, antes e depois da limpeza.

## Releases com release-please

O workflow `.github/workflows/release-please.yml` roda o [release-please](https://github.com/googleapis/release-please-action) a cada push na `main`. Ele lê os Conventional Commits desde a última release e mantém aberto um PR de release (`chore(main): release X.Y.Z`) com a próxima versão e o `CHANGELOG.md`. Quando esse PR entra, ele cria a tag `vX.Y.Z` e a GitHub Release.

### Como adotar

Na raiz do repositório:

- `release-please-config.json`, com o `release-type` (`node`, `simple`...) e, na adoção, um `bootstrap-sha` para ignorar o histórico anterior ao padrão.
- `.release-please-manifest.json`, com a versão atual (`{ ".": "0.0.1" }`).
- `.github/workflows/release-please.yml`:

```yaml
name: Release Please

on:
  push:
    branches: [main]

permissions:
  contents: write
  issues: write
  pull-requests: write

jobs:
  release-please:
    uses: inga-c/.github/.github/workflows/release-please.yml@v1
    secrets:
      app-id: ${{ secrets.RELEASE_APP_ID }}
      private-key: ${{ secrets.RELEASE_APP_PRIVATE_KEY }}
```

As permissões têm de estar no workflow que chama: o reutilizável não pode pedir mais do que recebe.

### Token: GitHub App ou GITHUB_TOKEN

- Com os secrets `app-id` (App ID ou Client ID) e `private-key` de um GitHub App da organização, o workflow gera um token de instalação com `actions/create-github-app-token`. O App precisa estar instalado no repositório com permissão de escrita em Contents, Issues e Pull requests.
- Sem eles, usa o `GITHUB_TOKEN`. Funciona, mas o que ele cria não dispara outros workflows: **o PR de release não roda os checks obrigatórios (`conventional-commits / commitlint` e `conventional-commits / pr-title`)** e fica bloqueado pela proteção da `main` até alguém disparar os checks (fechar e reabrir o PR, por exemplo) ou um admin fazer o merge. A tag e a Release também não disparam workflows de `push: tags` ou `release`.
- Nos dois casos, o repositório (ou a organização) precisa da opção **Settings › Actions › General › Allow GitHub Actions to create and approve pull requests** ligada.

### Outputs

| Output | Valor |
|---|---|
| `release_created` | `'true'` quando a execução criou a release (o PR de release acabou de entrar) |
| `tag_name` | Tag criada, como `v0.1.0` |
| `version` | Versão criada, como `0.1.0` |

Um job de deploy no mesmo workflow usa assim:

```yaml
  deploy:
    needs: release-please
    if: needs.release-please.outputs.release_created == 'true'
    runs-on: ubuntu-latest
    steps:
      - run: echo "Publicando ${{ needs.release-please.outputs.tag_name }}"
```

### Forçar uma versão

Para sair numa versão específica (a 1.0.0, por exemplo), use um commit com o rodapé `Release-As: 1.0.0`:

```bash
git commit --allow-empty -m "chore: lança a 1.0.0" -m "Release-As: 1.0.0"
```

## Check de comentários e supressões

O agente copia o que encontra no repositório: um `TODO` solto ou um `// ignore:` sem motivo vira padrão para o próximo. O check olha só as linhas que o PR acrescenta (código antigo não conta) em Dart, TypeScript/JavaScript e C#:

| O que entra | Resultado | Como passar |
|---|---|---|
| `TODO`, `FIXME`, `HACK` ou `XXX` num comentário sem issue | erro | `TODO(#123): o que falta`, ou um link da issue na linha |
| `// ignore:` ou `// ignore_for_file:` (Dart) sem motivo | erro | o porquê num comentário na linha de cima (regra [`document_ignores`](https://dart.dev/tools/linter-rules/document_ignores) do Dart) ou a issue na linha |
| `@ts-ignore` ou `@ts-nocheck` sem motivo | erro | o motivo na própria linha ou na de cima; melhor ainda, `@ts-expect-error descrição` |
| `eslint-disable...` sem motivo | erro | `// eslint-disable-next-line regra -- motivo` |
| `#pragma warning disable` sem motivo | erro | `#pragma warning disable CS0618 // motivo` |
| `[SuppressMessage]` sem `Justification` | erro | `Justification = "motivo"` |
| Comentário que só cita issue, RN ou fatia | aviso | explique o porquê que o código não diz; a referência sozinha vai no commit ou no PR |

Arquivos gerados ficam de fora (`*.g.dart`, `*.freezed.dart`, `l10n/gen/`, `*.Designer.cs`, `*.d.ts`, `node_modules/`, `build/`...). Outros saem pela entrada `exclude`.

### Como adotar

Crie `.github/workflows/comments-check.yml`:

```yaml
name: Comments check

on:
  pull_request:

jobs:
  comments-check:
    uses: inga-c/.github/.github/workflows/comments-check.yml@v1
```

O check se chama `comments-check / diff`. E acrescente ao `CLAUDE.md` (ou `AGENTS.md`) do repositório:

```markdown
## Comentários
- Comentário só para o porquê que o código não diz: regra de negócio, restrição externa, ADR. Nunca para narrar o que o código faz.
- Nada de histórico no código (número de issue, fatia, RN sozinhos): isso vai no commit, no PR e na spec.
- Contorno não se justifica em comentário: vira issue (`TODO(#123)`) ou se corrige a causa. Supressão de lint ou de tipo sempre com o motivo.
```

Não apague comentários antigos em massa: quem mexer num trecho tira dele a rastreabilidade velha.

Para rodar local: `python3 comments-check/check.py --base origin/main --head HEAD` dentro do repositório.

## Segurança e LGPD: Semgrep e gitleaks

Os dois olham só o que o PR acrescenta e, por padrão, rodam em **modo aviso**: anotam o achado na linha do PR e o check continua verde. Com `modo: obrigatorio`, o achado derruba o check.

| Regra | Onde vale | O que pega |
|---|---|---|
| `segredo-no-cliente` | `src/` (TS) | `service_role`, chave privada, `sb_secret_...` ou variável `VITE_*` com nome de segredo |
| `log-com-dado-pessoal` | `src/` e `supabase/functions/` (TS) | `console.*` com telefone, e-mail, CPF, nome do cliente ou o objeto inteiro do usuário |
| `html-sem-escape` | TSX | `dangerouslySetInnerHTML` |
| `log-com-dado-pessoal-dart` | Dart, menos testes e gerados | `debugPrint`, `print` ou `log` com telefone ou e-mail |
| `p/secrets` | tudo | conjunto do próprio Semgrep, baixado a cada execução; fora do ar, vira aviso |
| gitleaks | tudo | segredo em qualquer commit do PR, mesmo que saia num commit seguinte; além das regras padrão, a chave `sb_secret_...` do Supabase |

As anotações mostram a regra, o arquivo e a linha, nunca o trecho.

O que não pôde ser verificado também aparece:

| Situação | `aviso` | `obrigatorio` |
|---|---|---|
| A varredura do gitleaks parou no meio | falha | falha |
| Merge de 3 ou mais pais no PR: o gitleaks não vê o que foi escrito nele | anota | falha; refaça com merges de 2 pais |
| Arquivo que as regras próprias do Semgrep não conseguiram ler, todo ou em parte | anota | falha |
| Arquivo que só o `p/secrets` não conseguiu ler | anota | anota |
| O PR muda o `.gitleaksignore` ou um `.semgrepignore` | anota | anota |

### Como adotar

Crie `.github/workflows/seguranca.yml`:

```yaml
name: Segurança

on:
  pull_request:

permissions:
  contents: read

jobs:
  semgrep:
    uses: inga-c/.github/.github/workflows/semgrep.yml@v1

  gitleaks:
    uses: inga-c/.github/.github/workflows/gitleaks.yml@v1
```

Os checks se chamam `semgrep / diff` e `gitleaks / diff`. Antes de adotar, varra o histórico uma vez com `gitleaks git --redact=100 .`. Chave real no histórico se resolve trocando a chave, não reescrevendo o histórico.

### Quando o achado é falso positivo

- Semgrep: `// nosemgrep: nome-da-regra` na linha, com o motivo num comentário acima. Se a regra erra sempre no mesmo caso, corrija a regra aqui, com um caso `ok` novo.
- gitleaks: o fingerprint no `.gitleaksignore` do repositório, com o motivo num comentário. É a única exceção que vale: `.gitleaks.toml`, `.gitattributes` e o comentário `gitleaks:allow` do repositório são ignorados, para o PR não calar o check sem deixar sinal.

### Limites

- **Dart**: o suporte do Semgrep a Dart é experimental, então a regra de lá só casa texto. Ela não entende tipos, não segue variável (`final m = 'tel $phone'; print(m);` passa), não vê o objeto inteiro (`print(user)` passa) nem os loggers próprios do app. Pega o descuido comum, não garante a ausência de dado pessoal em log.
- **TypeScript**: as regras reconhecem o dado pelo nome da variável ou do campo. Telefone numa variável `x`, ou texto montado numa linha e registrado em outra, passa.
- **Arquivos pulados sem sinal**: o Semgrep não analisa arquivo com mais de 1 MB, e o gitleaks não vê arquivo que o git trata como binário nem chave escrita no nome do arquivo.
- **Lista padrão do Semgrep**: sem um `.semgrepignore` no repositório, ele pula, sem sinal, `tests/`, `test/`, `build/`, `dist/`, `vendor/` e `*.min.js`, entre outros.
- **Lista padrão do gitleaks**: ele também pula, sem sinal, `.gitleaks.toml`, `gitleaks.toml` e `*.gitleaks.toml`, lockfiles (`yarn.lock`, `package-lock.json`, `pnpm-lock.yaml`, `poetry.lock`, `Pipfile.lock`), `go.mod`, `go.sum`, `node_modules/`, imagens, fontes, PDF e binários (como `.svg`, `.png`, `.woff`, `.pdf`, `.bin`) e bibliotecas conhecidas, como `jquery.js`. Chave nesses arquivos não é vista. A lista não está completa aqui.
- **Exceção indireta**: quando o `.semgrepignore` usa `:include`, ou quando ele ou o `.gitleaksignore` é um symlink, mudar só o arquivo apontado não gera anotação.
- **Quem edita o PR**: `nosemgrep` e mudança no próprio `seguranca.yml` não geram anotação. A revisão do diff é que pega.

### Regra nova

Cada regra fica em `semgrep/regras/<linguagem>/<nome>.yaml`, com um arquivo de teste de mesmo nome ao lado, e precisa de pelo menos um caso `// ruleid:` (que ela pega) e um `// ok:` (que ela deixa passar). O CI recusa regra sem os dois. Para rodar local:

```bash
semgrep --test --metrics=off semgrep/regras
semgrep/conferir-casos.sh
```

## Desenvolvimento

- Testes do hook: `sh hooks/commit-msg.test.sh`.
- Testes do check de comentários: `python3 comments-check/test_check.py`. Cada regra tem um caso que precisa falhar e um que precisa passar, em Dart, TS e C#.
- Testes das regras do Semgrep: `semgrep --test --metrics=off semgrep/regras` e `semgrep/conferir-casos.sh`.
- Testes dos scripts de segurança: `semgrep/verificar.test.sh` e `gitleaks/verificar.test.sh`, com o `semgrep` e o `gitleaks` no PATH. `gitleaks/instalar.sh <pasta>` baixa a versão que o CI usa (Linux x64).
- Versão do commitlint: em `commitlint/package.json`, com o `package-lock.json` atualizado por `npm install --prefix commitlint`.
- O CI deste repositório roda os workflows reutilizáveis da própria branch e os testes de cada parte.
