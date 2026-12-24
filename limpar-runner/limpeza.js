'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GB = 1024 ** 3;
const DIA = 24 * 60 * 60 * 1000;

const LIMITES = {
  // Cache que passa do limite é apagado inteiro: a próxima execução baixa de novo, uma vez só.
  gradleDoRepositorio: 10,
  casa: {
    '.gradle': 8,
    '.nuget/packages': 3,
    '.pub-cache': 3,
    '.npm': 2,
    '.local/share/pnpm/store': 3,
    // O pnpm/action-setup guarda a store na pasta em que instala o pnpm.
    'setup-pnpm/node_modules/.bin/store': 3,
    '.cache/ms-playwright': 2,
    '.dartServer': 1,
  },
  imagensDocker: 10,
  buildDocker: 4,
  diasDaFerramenta: 30,
};

const REGISTRO = '.limpar-runner.json';
const MARCA_DE_USO = '.ultimo-uso';

function contexto(env = process.env, emContainer = fs.existsSync('/.dockerenv')) {
  const repositorio = env.RUNNER_WORKSPACE || '';
  return {
    proprio: env.RUNNER_ENVIRONMENT === 'self-hosted' && path.isAbsolute(repositorio),
    // Fora de container a máquina também é de outra pessoa ou de outros sistemas: além da pasta
    // do runner, só saem os processos e o emulador do job.
    compartilhada: !emContainer,
    repositorio,
    trabalho: path.dirname(repositorio),
    checkout: env.GITHUB_WORKSPACE || '',
    tmp: os.tmpdir(),
    tmpDoRunner: env.RUNNER_TEMP || '',
    ferramentas: env.RUNNER_TOOL_CACHE || '',
    casa: os.homedir(),
    caminhos: (env.PATH || '').split(path.delimiter),
    // Em 127.0.0.1 fora de container pode estar o Docker da própria máquina.
    dockerIsolado: emContainer && /^tcp:\/\/127\.0\.0\.1:\d+$/.test(env.DOCKER_HOST || ''),
    emulador: (env.INPUT_EMULADOR || '').trim(),
    avds: env.ANDROID_AVD_HOME || path.join(os.homedir(), '.android', 'avd'),
    arquivoDeAmbiente: env.GITHUB_ENV || '',
  };
}

const diz = (texto) => console.log(texto);
const avisa = (texto) => console.log(`::warning title=Limpeza do runner::${texto}`);
const emGB = (bytes) => `${(bytes / GB).toFixed(1)} GB`;

// Falha de limpeza vira aviso: não derruba um job que passou nem esconde o erro de um que falhou.
function tentar(nome, acao) {
  try {
    return acao();
  } catch (erro) {
    avisa(`${nome}: ${String(erro.message).split('\n')[0]}`);
    return undefined;
  }
}

const lista = (pasta) => {
  try {
    return fs.readdirSync(pasta);
  } catch {
    return [];
  }
};

const dentroDe = (pasta, alvo) => {
  const relativo = path.relative(pasta, alvo);
  return relativo !== '' && !relativo.startsWith('..') && !path.isAbsolute(relativo);
};

const apagar = (alvo) => fs.rmSync(alvo, { recursive: true, force: true, maxRetries: 3 });

function tamanho(pasta) {
  if (!fs.existsSync(pasta)) return 0;
  const saida = execFileSync('du', ['-sk', pasta], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return Number.parseInt(saida, 10) * 1024;
}

function discoUsado(pasta) {
  const disco = fs.statfsSync(pasta);
  return (disco.blocks - disco.bfree) * disco.bsize;
}

// O runner marca com RUNNER_TRACKING_ID tudo o que os passos iniciam. Só esses processos contam.
function processosDeJobs() {
  const marca = /RUNNER_TRACKING_ID=github_/;
  if (process.platform === 'linux') {
    return lista('/proc')
      .filter((nome) => /^\d+$/.test(nome))
      .flatMap((pid) => {
        try {
          if (!marca.test(fs.readFileSync(`/proc/${pid}/environ`, 'utf8'))) return [];
          const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
          const estado = stat.slice(stat.lastIndexOf(')') + 2)[0];
          if (estado === 'Z') return [];
          return [{ pid: Number(pid), nome: stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')) }];
        } catch {
          return [];
        }
      });
  }
  return execFileSync('ps', ['-Eaxww', '-o', 'pid=,command='], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\n')
    .filter((linha) => marca.test(linha))
    .map((linha) => linha.trim().match(/^(\d+)\s+(\S+)/))
    .filter(Boolean)
    .map(([, pid, comando]) => ({ pid: Number(pid), nome: path.basename(comando) }));
}

function paisDosProcessos() {
  return new Map(
    execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((linha) => linha.trim().split(/\s+/).map(Number)),
  );
}

// O macOS esconde o ambiente dos programas do próprio sistema (sh, sleep), então a marca do
// runner não aparece neles. Ali vale também o processo órfão aberto na pasta de trabalho; quem
// tem um terminal ou editor por cima não é órfão e fica.
function orfaosNaPasta(processos, pais, trabalho) {
  const naPasta = new Map(
    processos.filter(({ pasta }) => dentroDe(trabalho, pasta)).map((processo) => [processo.pid, processo]),
  );
  return [...naPasta.values()].filter(({ pid }) => {
    let topo = pid;
    while (naPasta.has(pais.get(topo))) topo = pais.get(topo);
    return pais.get(topo) === 1;
  });
}

function pastasDosProcessosNoMac() {
  let saida;
  try {
    saida = execFileSync('lsof', ['-a', '-d', 'cwd', '-u', String(process.getuid()), '-Fpcn'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (erro) {
    // O lsof sai com 1 quando não consegue ler algum processo, mesmo listando os outros.
    saida = String(erro.stdout || '');
  }
  return saida
    .split(/^p/m)
    .map((bloco) => bloco.match(/^(\d+)\nc(.*)\n[^]*^n(.*)$/m))
    .filter(Boolean)
    .map(([, pid, nome, pasta]) => ({ pid: Number(pid), nome, pasta }));
}

function familiaDestePasso(pais) {
  const familia = new Set();
  for (let pid = process.pid; pid && !familia.has(pid); pid = pais.get(pid)) familia.add(pid);
  return familia;
}

const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    return erro.code === 'EPERM';
  }
};

const espera = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function processosSoltos(ctx) {
  const pais = paisDosProcessos();
  const familia = familiaDestePasso(pais);
  const achados = processosDeJobs();
  if (process.platform === 'darwin') {
    achados.push(...orfaosNaPasta(pastasDosProcessosNoMac(), pais, ctx.trabalho));
  }
  return [...new Map(achados.map((processo) => [processo.pid, processo])).values()].filter(
    ({ pid }) => !familia.has(pid) && vivo(pid),
  );
}

function encerrarProcessos(ctx) {
  const soltos = processosSoltos(ctx);
  const sinal = (pid, tipo) => {
    try {
      process.kill(pid, tipo);
    } catch {
      // Terminou sozinho entre a lista e o sinal.
    }
  };
  soltos.forEach(({ pid }) => sinal(pid, 'SIGTERM'));
  for (let i = 0; i < 20 && soltos.some(({ pid }) => vivo(pid)); i += 1) espera(250);
  soltos.filter(({ pid }) => vivo(pid)).forEach(({ pid }) => sinal(pid, 'SIGKILL'));
  if (soltos.length) diz(`Processos encerrados: ${soltos.map(({ nome }) => nome).join(', ')}`);
}

// Os canais de diagnóstico do .NET levam o pid do dono; os do runner em execução ficam.
function canalDeProcessoVivo(nome) {
  const canal = nome.match(/^(?:clr-debug-pipe|dotnet-diagnostic)-(\d+)-/);
  return canal !== null && vivo(Number(canal[1]));
}

function apagarTemporarios(ctx, antes) {
  if (ctx.compartilhada) return;
  const existiam = new Set(antes);
  const novos = lista(ctx.tmp).filter((nome) => {
    const alvo = path.join(ctx.tmp, nome);
    const guardaORunner = alvo === ctx.trabalho || dentroDe(alvo, ctx.trabalho);
    return !existiam.has(nome) && !guardaORunner && !canalDeProcessoVivo(nome);
  });
  novos.forEach((nome) => tentar(nome, () => apagar(path.join(ctx.tmp, nome))));
  if (novos.length) diz(`Temporários apagados em ${ctx.tmp}: ${novos.length}`);
}

// O .git fica: é o que evita baixar o repositório inteiro na próxima execução.
function apagarCheckout(ctx, checkout) {
  if (!checkout || !dentroDe(ctx.trabalho, checkout)) return;
  lista(checkout)
    .filter((nome) => nome !== '.git')
    .forEach((nome) => tentar(nome, () => apagar(path.join(checkout, nome))));
}

function docker(...args) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120000,
  }).trim();
}

function tamanhoEmBytes(texto) {
  const partes = texto.match(/^([\d.]+)\s*([kMGT]?)B/);
  if (!partes) return 0;
  return Number(partes[1]) * { '': 1, k: 1e3, M: 1e6, G: 1e9, T: 1e12 }[partes[2]];
}

// Só no Docker isolado do runner, que atende um job por vez: tudo o que está nele é de teste.
function limparDocker(ctx) {
  if (!ctx.dockerIsolado) return;
  const containers = docker('ps', '-aq').split('\n').filter(Boolean);
  if (containers.length) {
    docker('rm', '-f', '-v', ...containers);
    diz(`Containers removidos: ${containers.length}`);
  }
  docker('network', 'prune', '-f');
  docker('volume', 'prune', '-a', '-f');
  docker('image', 'prune', '-f');
  docker('builder', 'prune', '-f', '--max-used-space', `${LIMITES.buildDocker}gb`);
  const imagens = docker('system', 'df', '--format', '{{.Type}}\t{{.Size}}')
    .split('\n')
    .find((linha) => linha.startsWith('Images\t'));
  if (imagens && tamanhoEmBytes(imagens.split('\t')[1]) > LIMITES.imagensDocker * 1e9) {
    docker('image', 'prune', '-a', '-f');
    diz(`Imagens do Docker passaram de ${LIMITES.imagensDocker} GB e foram apagadas`);
  }
}

function limitarCaches(ctx) {
  const caches = lista(ctx.repositorio)
    .filter((nome) => nome.startsWith('.gradle'))
    .map((nome) => [path.join(ctx.repositorio, nome), LIMITES.gradleDoRepositorio]);
  if (!ctx.compartilhada) {
    for (const [nome, limite] of Object.entries(LIMITES.casa)) {
      caches.push([path.join(ctx.casa, nome), limite]);
    }
  }
  for (const [pasta, limite] of caches) {
    tentar(pasta, () => {
      const ocupado = tamanho(pasta);
      if (ocupado <= limite * GB) return;
      apagar(pasta);
      diz(`Cache apagado por passar de ${limite} GB: ${pasta} (${emGB(ocupado)})`);
    });
  }
}

// Cada versão de ferramenta usada no job ganha a data de hoje; a parada há muito tempo sai.
function apagarFerramentasSemUso(ctx, agora = Date.now()) {
  if (!ctx.ferramentas || (ctx.compartilhada && !dentroDe(ctx.trabalho, ctx.ferramentas))) return;
  for (const ferramenta of lista(ctx.ferramentas)) {
    for (const versao of lista(path.join(ctx.ferramentas, ferramenta))) {
      const pasta = path.join(ctx.ferramentas, ferramenta, versao);
      if (!fs.statSync(pasta).isDirectory()) continue;
      const marca = path.join(pasta, MARCA_DE_USO);
      const usada = ctx.caminhos.some((caminho) => dentroDe(pasta, caminho));
      if (usada || !fs.existsSync(marca)) {
        fs.writeFileSync(marca, '');
        fs.utimesSync(marca, agora / 1000, agora / 1000);
      } else if (agora - fs.statSync(marca).mtimeMs > LIMITES.diasDaFerramenta * DIA) {
        apagar(pasta);
        diz(`Ferramenta sem uso há ${LIMITES.diasDaFerramenta} dias apagada: ${ferramenta} ${versao}`);
      }
    }
  }
}

function apagarEmulador(ctx) {
  if (!ctx.emulador) return;
  if (!/^[\w-][\w.-]*$/.test(ctx.emulador)) throw new Error('nome de emulador inválido');
  apagar(path.join(ctx.avds, `${ctx.emulador}.avd`));
  apagar(path.join(ctx.avds, `${ctx.emulador}.ini`));
}

function medir(ctx, momento) {
  const partes = [`disco usado ${emGB(discoUsado(ctx.trabalho))}`];
  partes.push(`repositório ${emGB(tamanho(ctx.repositorio))}`);
  if (!ctx.compartilhada) partes.push(`${lista(ctx.tmp).length} itens em ${ctx.tmp}`);
  partes.push(`${processosSoltos(ctx).length} processos de job`);
  if (ctx.dockerIsolado) {
    const conta = (...args) => docker(...args).split('\n').filter(Boolean).length;
    const redes = conta('network', 'ls', '-q', '--filter', 'type=custom');
    partes.push(
      `Docker: ${conta('ps', '-aq')} containers, ${redes} redes, ${conta('volume', 'ls', '-q')} volumes`,
    );
  }
  if (ctx.emulador) {
    const existe = fs.existsSync(path.join(ctx.avds, `${ctx.emulador}.avd`));
    partes.push(`emulador ${existe ? 'presente' : 'ausente'}`);
  }
  diz(`${momento}: ${partes.join('; ')}`);
}

function limpar(ctx, registro) {
  tentar('processos', () => encerrarProcessos(ctx));
  tentar('Docker', () => limparDocker(ctx));
  tentar('emulador', () => apagarEmulador(ctx));
  if (!registro) return;
  tentar('temporários', () => apagarTemporarios(ctx, registro.tmp));
  tentar('checkout', () => apagarCheckout(ctx, registro.checkout));
}

function lerRegistro(ctx) {
  try {
    const registro = JSON.parse(fs.readFileSync(path.join(ctx.trabalho, REGISTRO), 'utf8'));
    return Array.isArray(registro.tmp) ? registro : undefined;
  } catch {
    return undefined;
  }
}

function inicio(ctx) {
  if (!ctx.proprio) {
    diz('Runner do GitHub: a máquina é descartada no fim, não há o que limpar.');
    return;
  }
  // O registro só sobra quando o fim do job anterior não rodou (queda do runner ou da máquina).
  const pendente = lerRegistro(ctx);
  if (pendente) diz('O job anterior terminou sem limpar; limpando agora.');
  limpar(ctx, pendente);
  const registro = { tmp: lista(ctx.tmp), checkout: ctx.checkout };
  fs.writeFileSync(path.join(ctx.trabalho, REGISTRO), JSON.stringify(registro));
  // Na máquina compartilhada a pasta temporária também é de outros. O job passa a usar a do
  // runner, que o próprio runner esvazia a cada job.
  if (ctx.compartilhada && ctx.tmpDoRunner && ctx.arquivoDeAmbiente) {
    fs.appendFileSync(ctx.arquivoDeAmbiente, `TMPDIR=${ctx.tmpDoRunner}\n`);
  }
  tentar('medida', () => medir(ctx, 'Início do job'));
}

function fim(ctx) {
  if (!ctx.proprio) return;
  tentar('medida', () => medir(ctx, 'Antes da limpeza'));
  limpar(ctx, lerRegistro(ctx));
  tentar('ferramentas', () => apagarFerramentasSemUso(ctx));
  tentar('caches', () => limitarCaches(ctx));
  apagar(path.join(ctx.trabalho, REGISTRO));
  tentar('medida', () => medir(ctx, 'Depois da limpeza'));
}

module.exports = {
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
  tentar,
};
