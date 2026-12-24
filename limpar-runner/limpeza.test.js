'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, beforeEach, test } = require('node:test');

const {
  GB,
  LIMITES,
  MARCA_DE_USO,
  REGISTRO,
  apagarFerramentasSemUso,
  contexto,
  fim,
  inicio,
  orfaosNaPasta,
  tamanhoEmBytes,
} = require('./limpeza');

let raiz;
let ctx;
let filhos;
const variaveis = { ...process.env };

const cria = (...partes) => {
  const alvo = path.join(raiz, ...partes);
  fs.mkdirSync(path.dirname(alvo), { recursive: true });
  fs.writeFileSync(alvo, 'x');
  return alvo;
};
const existe = (...partes) => fs.existsSync(path.join(raiz, ...partes));

// Docker de mentira: guarda os containers num arquivo e anota os comandos recebidos.
function dockerDeMentira(tamanhoDasImagens = '1.5GB') {
  const bin = path.join(raiz, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(raiz, 'containers'), 'a1\nb2\n');
  fs.writeFileSync(
    path.join(bin, 'docker'),
    `#!/bin/sh
echo "$*" >> "${raiz}/comandos"
case "$1" in
  ps) cat "${raiz}/containers" ;;
  rm) : > "${raiz}/containers" ;;
  system) printf 'Images\\t${tamanhoDasImagens}\\nContainers\\t0B\\n' ;;
esac
`,
    { mode: 0o755 },
  );
  process.env.PATH = `${bin}${path.delimiter}${variaveis.PATH}`;
}
const comandos = () =>
  existe('comandos') ? fs.readFileSync(path.join(raiz, 'comandos'), 'utf8').split('\n') : [];

const processoDeJob = (marca) => {
  const filho = spawn('sleep', ['60'], {
    stdio: 'ignore',
    env: { ...process.env, RUNNER_TRACKING_ID: marca },
  });
  filhos.push(filho);
  return filho;
};
const terminou = (filho) =>
  new Promise((resolve) => {
    if (filho.exitCode !== null || filho.signalCode !== null) resolve(true);
    filho.once('exit', () => resolve(true));
    setTimeout(() => resolve(false), 1000).unref();
  });

beforeEach(() => {
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'limpar-runner-'));
  filhos = [];
  for (const pasta of ['tmp/work/app/app', 'tmp/work/_temp', 'casa', 'ferramentas']) {
    fs.mkdirSync(path.join(raiz, pasta), { recursive: true });
  }
  ctx = {
    proprio: true,
    compartilhada: false,
    repositorio: path.join(raiz, 'tmp/work/app'),
    trabalho: path.join(raiz, 'tmp/work'),
    checkout: path.join(raiz, 'tmp/work/app/app'),
    tmp: path.join(raiz, 'tmp'),
    tmpDoRunner: path.join(raiz, 'tmp/work/_temp'),
    ferramentas: path.join(raiz, 'ferramentas'),
    casa: path.join(raiz, 'casa'),
    caminhos: [],
    dockerIsolado: false,
    emulador: '',
    avds: path.join(raiz, 'casa/.android/avd'),
    arquivoDeAmbiente: path.join(raiz, 'ambiente'),
  };
});

afterEach(() => {
  filhos.forEach((filho) => filho.kill('SIGKILL'));
  process.env.PATH = variaveis.PATH;
  fs.rmSync(raiz, { recursive: true, force: true });
});

test('apaga os temporários do job e guarda os que já existiam', () => {
  cria('tmp/antigo');
  inicio(ctx);
  cria('tmp/playwright_abc/perfil');
  fim(ctx);
  assert.ok(!existe('tmp/playwright_abc'));
  assert.ok(existe('tmp/antigo'));
  assert.ok(existe('tmp/work'));
});

test('guarda o canal do .NET de processo vivo e apaga o de processo morto', () => {
  const morto = spawnSync('true').pid;
  inicio(ctx);
  cria(`tmp/dotnet-diagnostic-${process.pid}-1-socket`);
  cria(`tmp/dotnet-diagnostic-${morto}-1-socket`);
  fim(ctx);
  assert.ok(existe(`tmp/dotnet-diagnostic-${process.pid}-1-socket`));
  assert.ok(!existe(`tmp/dotnet-diagnostic-${morto}-1-socket`));
});

test('esvazia o checkout, sem o .git e sem o cache do Gradle ao lado', () => {
  inicio(ctx);
  cria('tmp/work/app/app/build/app.apk');
  cria('tmp/work/app/app/android/key.properties');
  cria('tmp/work/app/app/.git/config');
  cria('tmp/work/app/.gradle-marca/caches/x');
  fim(ctx);
  assert.deepEqual(fs.readdirSync(ctx.checkout), ['.git']);
  assert.ok(existe('tmp/work/app/.gradle-marca/caches/x'));
});

test('não apaga checkout fora da pasta de trabalho do runner', () => {
  const fora = cria('outro/arquivo');
  inicio({ ...ctx, checkout: path.dirname(fora) });
  fim({ ...ctx, checkout: path.dirname(fora) });
  assert.ok(fs.existsSync(fora));
});

test('limpa no início o que um job interrompido deixou', () => {
  inicio(ctx);
  cria('tmp/sobra');
  cria('tmp/work/app/app/build/x');
  assert.ok(existe('tmp/work', REGISTRO));
  inicio({ ...ctx, checkout: path.join(ctx.trabalho, 'outro/outro') });
  assert.ok(!existe('tmp/sobra'));
  assert.ok(!existe('tmp/work/app/app/build'));
});

test('sem registro de interrupção, o início não apaga arquivo nenhum', () => {
  cria('tmp/antigo');
  cria('tmp/work/app/app/arquivo');
  inicio(ctx);
  assert.ok(existe('tmp/antigo'));
  assert.ok(existe('tmp/work/app/app/arquivo'));
});

test('encerra só os processos marcados pelo runner', async () => {
  inicio(ctx);
  const doJob = processoDeJob('github_teste');
  const alheio = processoDeJob('');
  await new Promise((resolve) => setTimeout(resolve, 200));
  fim(ctx);
  assert.ok(await terminou(doJob));
  assert.equal(await terminou(alheio), false);
});

test('encerra à força o processo do job que ignora o pedido de saída', async () => {
  inicio(ctx);
  const teimoso = spawn('sh', ['-c', 'trap "" TERM; echo pronto; while :; do sleep 0.2; done'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, RUNNER_TRACKING_ID: 'github_teste' },
  });
  filhos.push(teimoso);
  await new Promise((resolve) => teimoso.stdout.once('data', resolve));
  fim(ctx);
  assert.ok(await terminou(teimoso));
  assert.equal(teimoso.signalCode, 'SIGKILL');
});

test('guarda a pasta do runner em /tmp mesmo fora da lista do início', () => {
  inicio(ctx);
  const registro = path.join(ctx.trabalho, REGISTRO);
  fs.writeFileSync(registro, JSON.stringify({ tmp: [], checkout: '' }));
  cria('tmp/work/outro/outro/arquivo');
  cria('tmp/sobra');
  fim(ctx);
  assert.ok(existe('tmp/work/outro/outro/arquivo'));
  assert.ok(!existe('tmp/sobra'));
});

test('guarda a pasta de /tmp que tem a do runner mais fundo', () => {
  const trabalho = path.join(raiz, 'tmp/r/work');
  const fundo = {
    ...ctx,
    trabalho,
    repositorio: path.join(trabalho, 'app'),
    checkout: path.join(trabalho, 'app/app'),
  };
  cria('tmp/r/work/outro/outro/arquivo');
  inicio(fundo);
  fs.writeFileSync(path.join(trabalho, REGISTRO), JSON.stringify({ tmp: [], checkout: '' }));
  fim(fundo);
  assert.ok(existe('tmp/r/work/outro/outro/arquivo'));
});

test('órfão da pasta de trabalho é do job; o que tem um terminal por cima não é', () => {
  const pais = new Map([[10, 1], [11, 10], [20, 1], [21, 20], [30, 1]]);
  const processos = [
    { pid: 10, pasta: '/r/_work/app/app' },
    { pid: 11, pasta: '/r/_work/app/app/x' },
    { pid: 20, pasta: '/Applications' },
    { pid: 21, pasta: '/r/_work/app/app' },
    { pid: 30, pasta: '/r' },
  ];
  assert.deepEqual(
    orfaosNaPasta(processos, pais, '/r/_work').map(({ pid }) => pid),
    [10, 11],
  );
});

test('em máquina compartilhada não toca em /tmp nem nos caches da pessoa', () => {
  const compartilhada = { ...ctx, compartilhada: true };
  LIMITES.casa['.pub-cache'] = -1;
  try {
    inicio(compartilhada);
    cria('tmp/arquivo-da-pessoa');
    cria('casa/.pub-cache/pacote');
    cria('tmp/work/app/app/build/x');
    fim(compartilhada);
  } finally {
    LIMITES.casa['.pub-cache'] = 3;
  }
  assert.ok(existe('tmp/arquivo-da-pessoa'));
  assert.ok(existe('casa/.pub-cache/pacote'));
  assert.ok(!existe('tmp/work/app/app/build'));
  assert.equal(fs.readFileSync(ctx.arquivoDeAmbiente, 'utf8'), `TMPDIR=${ctx.tmpDoRunner}\n`);
});

test('apaga só o emulador informado', () => {
  cria('casa/.android/avd/test.avd/disco');
  cria('casa/.android/avd/test.ini');
  cria('casa/.android/avd/Pixel.avd/disco');
  inicio({ ...ctx, emulador: 'test' });
  fim({ ...ctx, emulador: 'test' });
  assert.deepEqual(fs.readdirSync(ctx.avds), ['Pixel.avd']);
});

test('recusa nome de emulador que sai da pasta', () => {
  const fora = cria('casa/.android/fora.avd/disco');
  inicio({ ...ctx, emulador: '../fora' });
  fim({ ...ctx, emulador: '../fora' });
  assert.ok(fs.existsSync(fora));
});

test('mantém o cache dentro do limite e apaga o que passou', () => {
  cria('tmp/work/app/.gradle-marca/x');
  cria('casa/.npm/x');
  const antes = LIMITES.gradleDoRepositorio;
  LIMITES.gradleDoRepositorio = 1 / GB;
  try {
    inicio(ctx);
    fim(ctx);
  } finally {
    LIMITES.gradleDoRepositorio = antes;
  }
  assert.ok(!existe('tmp/work/app/.gradle-marca'));
  assert.ok(existe('casa/.npm/x'));
});

test('a store do pnpm instalado pelo pnpm/action-setup também tem limite', () => {
  const store = 'setup-pnpm/node_modules/.bin/store';
  const antes = LIMITES.casa[store];
  assert.equal(antes, 3);
  cria('casa', store, 'v10/x');
  cria('casa/setup-pnpm/node_modules/.bin/pnpm');
  LIMITES.casa[store] = 1 / GB;
  try {
    inicio(ctx);
    fim(ctx);
  } finally {
    LIMITES.casa[store] = antes;
  }
  assert.ok(!existe('casa', store));
  assert.ok(existe('casa/setup-pnpm/node_modules/.bin/pnpm'));
});

test('apaga a ferramenta parada e guarda a usada no job', () => {
  const dia = 24 * 60 * 60 * 1000;
  cria('ferramentas/flutter/antiga/bin/flutter');
  cria('ferramentas/flutter/usada/bin/flutter');
  const usando = { ...ctx, caminhos: [path.join(ctx.ferramentas, 'flutter/usada/bin')] };
  apagarFerramentasSemUso(usando);
  assert.ok(existe('ferramentas/flutter/antiga', MARCA_DE_USO));
  apagarFerramentasSemUso(usando, Date.now() + 29 * dia);
  assert.ok(existe('ferramentas/flutter/antiga'));
  apagarFerramentasSemUso(usando, Date.now() + 31 * dia);
  assert.ok(!existe('ferramentas/flutter/antiga'));
  assert.ok(existe('ferramentas/flutter/usada/bin/flutter'));
});

test('em máquina compartilhada, só cuida das ferramentas da pasta do runner', () => {
  const daPessoa = cria('ferramentas/node/22/bin/node');
  const doRunner = cria('tmp/work/_tool/node/22/bin/node');
  const compartilhada = { ...ctx, compartilhada: true };
  apagarFerramentasSemUso(compartilhada);
  apagarFerramentasSemUso({ ...compartilhada, ferramentas: path.join(ctx.trabalho, '_tool') });
  assert.ok(!existe('ferramentas/node/22', MARCA_DE_USO));
  assert.ok(fs.existsSync(daPessoa));
  assert.ok(existe('tmp/work/_tool/node/22', MARCA_DE_USO));
  assert.ok(fs.existsSync(doRunner));
});

test('no Docker isolado, remove containers, redes e volumes e limita o cache', () => {
  dockerDeMentira();
  inicio({ ...ctx, dockerIsolado: true });
  fs.writeFileSync(path.join(raiz, 'comandos'), '');
  fs.writeFileSync(path.join(raiz, 'containers'), 'c3\n');
  fim({ ...ctx, dockerIsolado: true });
  const recebidos = comandos();
  assert.ok(recebidos.includes('rm -f -v c3'));
  assert.ok(recebidos.includes('network prune -f'));
  assert.ok(recebidos.includes('volume prune -a -f'));
  assert.ok(recebidos.includes('builder prune -f --max-used-space 4gb'));
  assert.ok(!recebidos.includes('image prune -a -f'));
});

test('imagens acima do limite são apagadas', () => {
  dockerDeMentira('10.4GB');
  fim({ ...ctx, dockerIsolado: true });
  assert.ok(comandos().includes('image prune -a -f'));
});

test('sem Docker isolado, nenhum comando do Docker roda', () => {
  dockerDeMentira();
  inicio(ctx);
  fim(ctx);
  assert.deepEqual(comandos(), []);
});

test('só reconhece como isolado o Docker em 127.0.0.1', () => {
  const isolado = (endereco) => contexto({ DOCKER_HOST: endereco }, true).dockerIsolado;
  assert.ok(isolado('tcp://127.0.0.1:2375'));
  assert.ok(!isolado('unix:///var/run/docker.sock'));
  assert.ok(!isolado('tcp://10.0.0.5:2375'));
  assert.ok(!isolado(undefined));
});

test('fora de container, o Docker em 127.0.0.1 não conta como isolado', () => {
  dockerDeMentira();
  const daMaquina = contexto({ DOCKER_HOST: 'tcp://127.0.0.1:2375' }, false);
  assert.equal(daMaquina.compartilhada, true);
  assert.equal(daMaquina.dockerIsolado, false);
  inicio({ ...ctx, compartilhada: true, dockerIsolado: daMaquina.dockerIsolado });
  fim({ ...ctx, compartilhada: true, dockerIsolado: daMaquina.dockerIsolado });
  assert.deepEqual(comandos(), []);
});

test('a máquina é compartilhada quando não há /.dockerenv', () => {
  assert.equal(contexto({}).compartilhada, !fs.existsSync('/.dockerenv'));
});

test('no runner do GitHub não faz nada', () => {
  const doGithub = contexto({ RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_WORKSPACE: '/x/app' });
  assert.equal(doGithub.proprio, false);
  inicio({ ...ctx, proprio: false });
  cria('tmp/arquivo');
  cria('tmp/work/app/app/arquivo');
  cria('ferramentas/node/22/bin/node');
  fim({ ...ctx, proprio: false });
  assert.ok(!existe('ferramentas/node/22', MARCA_DE_USO));
  assert.ok(existe('tmp/arquivo'));
  assert.ok(existe('tmp/work/app/app/arquivo'));
  assert.ok(!existe('tmp/work', REGISTRO));
});

test('falha da limpeza vira aviso e não derruba o job', () => {
  const passo = spawnSync(process.execPath, [path.join(__dirname, 'inicio.js')], {
    encoding: 'utf8',
    env: {
      PATH: variaveis.PATH,
      RUNNER_ENVIRONMENT: 'self-hosted',
      RUNNER_WORKSPACE: path.join(raiz, 'nao-existe/app'),
    },
  });
  assert.equal(passo.status, 0);
  assert.match(passo.stdout, /::warning title=Limpeza do runner::/);
});

test('lê os tamanhos do Docker', () => {
  assert.equal(tamanhoEmBytes('6.56GB'), 6.56e9);
  assert.equal(tamanhoEmBytes('512kB'), 512e3);
  assert.equal(tamanhoEmBytes('0B'), 0);
});
