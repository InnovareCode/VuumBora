#!/usr/bin/env node
/**
 * Publica atualização dos apps no nosso servidor (docs/atualizacao-dos-apps.md).
 *
 *   npm run atualizacao -- publicar motorista            código e imagens, sem instalar nada
 *   npm run atualizacao -- apk motorista <arquivo.apk>   app completo (quando a parte nativa muda)
 *   npm run atualizacao -- minima motorista 0.8.0        abaixo dela o app pede para atualizar
 *   npm run atualizacao -- nativo motorista [--novo]     confere a parte nativa; --novo registra a que vai no próximo APK
 *
 * Vai para o ambiente de TESTE. Para o oficial, `--ambiente=oficial` (só com o ok do dono).
 * A chave privada fica fora do repositório: ~/.vuumbora/atualizacoes/private-key.pem (ou VUUMBORA_UPDATES_KEY).
 */
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, createSign, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APPS = { motorista: 'driver', passageiro: 'passenger' };
// Ids públicos (vão dentro do app), os mesmos de apps/*/.env.example.
const GOOGLE_WEB_CLIENT_ID = '400404087661-n97hhiak4ar5sol026pqn0e4p77hr4kg.apps.googleusercontent.com';
const AMBIENTES = {
  teste: { server: 'https://hml.vuumbora.com.br', perfil: 'preview' },
  oficial: { server: 'https://api.vuumbora.com.br', perfil: 'production' },
};
const TIPOS = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', wav: 'audio/wav', json: 'application/json' };

const falha = (texto) => { console.error(`[atualizacao] ${texto}`); process.exit(1); };
const args = process.argv.slice(2);
const opcoes = args.filter((arg) => arg.startsWith('--'));
const [comando, produto, valor] = args.filter((arg) => !arg.startsWith('--'));
const app = APPS[produto] ?? falha('uso: publicar|apk|minima|nativo <motorista|passageiro> [arquivo|versao] [--ambiente=teste|oficial]');
const ambiente = AMBIENTES[opcoes.find((o) => o.startsWith('--ambiente='))?.slice(11) ?? 'teste'] ?? falha('ambiente: teste ou oficial');
const dir = join(ROOT, 'apps', app);
const lerJson = (nome) => JSON.parse(readFileSync(join(dir, nome), 'utf8'));
const nativo = lerJson('nativo.json');
const { version } = lerJson('package.json');
const requireDoApp = createRequire(join(dir, 'package.json'));
const requireDoExpo = createRequire(requireDoApp.resolve('expo/package.json'));

const hash = (alg, body, saida) => createHash(alg).update(body).digest(saida);
let chave;
const assinar = (texto) => {
  if (!chave) {
    chave = createPrivateKey(readFileSync(process.env.VUUMBORA_UPDATES_KEY ?? join(homedir(), '.vuumbora', 'atualizacoes', 'private-key.pem')));
    const publica = (k) => createPublicKey(k).export({ type: 'spki', format: 'pem' });
    if (publica(chave) !== publica(readFileSync(join(dir, 'certs', 'certificate.pem')))) falha('a chave privada não é a do certificado que está no app.');
  }
  return createSign('RSA-SHA256').update(texto, 'utf8').sign(chave, 'base64');
};

const ambienteDoBuild = { ...process.env, VUUMBORA_BUILD_PROFILE: ambiente.perfil, NODE_ENV: 'production', EXPO_PUBLIC_API_URL: ambiente.server, EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: GOOGLE_WEB_CLIENT_ID };

/** Tudo que entra na parte nativa (módulos, plugins, permissões, sons), menos a versão e a pasta `android` gerada. */
async function impressaoNativa() {
  // Endereço fixo: o servidor de destino não é mudança nativa que interesse aqui.
  Object.assign(process.env, { EXPO_PUBLIC_API_URL: AMBIENTES.teste.server, NODE_ENV: 'production' });
  const { createFingerprintAsync, SourceSkips } = requireDoExpo('@expo/fingerprint');
  const { hash: valorDaImpressao } = await createFingerprintAsync(dir, {
    platforms: ['android'],
    silent: true,
    ignorePaths: ['android/**/*', 'ios/**/*'],
    sourceSkips: SourceSkips.ExpoConfigVersions | SourceSkips.ExpoConfigRuntimeVersionIfString,
  });
  return valorDaImpressao;
}

async function enviar(release, arquivos) {
  const texto = JSON.stringify({ server: ambiente.server, app, platform: 'android', createdAt: new Date().toISOString(), ...release });
  const anunciar = async () => {
    const resposta = await fetch(`${ambiente.server}/v1/app-updates/releases`, {
      method: 'POST', body: texto, headers: { 'content-type': 'application/vnd.vuumbora.release+json', 'x-release-signature': assinar(texto) },
    });
    const corpo = await resposta.json().catch(() => null);
    if (!corpo?.ok) falha(`o servidor recusou: ${resposta.status} ${corpo?.error?.code ?? ''}`);
    return corpo.data;
  };
  const { missing } = await anunciar();
  for (const sha256 of missing) {
    const resposta = await fetch(`${ambiente.server}/v1/app-updates/files/${sha256}`, { method: 'PUT', body: arquivos.get(sha256), headers: { 'content-type': 'application/octet-stream' } });
    if (!resposta.ok) falha(`envio de arquivo recusado: ${resposta.status}`);
  }
  if (!(await anunciar()).live) falha('os arquivos foram enviados, mas a publicação não entrou no ar.');
  console.log(`[atualizacao] no ar em ${ambiente.server}: ${produto} ${release.version} (${release.kind}, ${missing.length} arquivo(s) novo(s))`);
}

async function publicar() {
  const sujo = execFileSync('git', ['status', '--porcelain', '-uno', '--', 'packages', `apps/${app}`], { cwd: ROOT, encoding: 'utf8' }).trim();
  if (sujo) falha(`há mudança sem commit; publique só o que foi conferido:\n${sujo}`);
  if ((await impressaoNativa()) !== nativo.impressao) {
    falha('a parte nativa mudou desde o último APK: esta versão quebraria o app instalado. Gere um APK novo (docs/atualizacao-dos-apps.md).');
  }
  const saida = mkdtempSync(join(tmpdir(), 'vb-atualizacao-'));
  try {
    execFileSync(process.execPath, [join(dirname(requireDoExpo.resolve('@expo/cli/package.json')), requireDoExpo('@expo/cli/package.json').bin['expo-internal']), 'export', '--platform', 'android', '--output-dir', saida], { cwd: dir, env: ambienteDoBuild, stdio: ['ignore', 'ignore', 'inherit'] });
    const { fileMetadata } = JSON.parse(readFileSync(join(saida, 'metadata.json'), 'utf8'));
    const arquivos = new Map();
    const files = new Map();
    const descrever = (caminho, ext) => {
      const body = readFileSync(join(saida, caminho));
      const sha256 = hash('sha256', body, 'hex');
      const contentType = ext ? (TIPOS[ext] ?? 'application/octet-stream') : 'application/javascript';
      arquivos.set(sha256, body);
      files.set(sha256, { sha256, size: body.length, contentType });
      return { hash: hash('sha256', body, 'base64url'), key: hash('md5', body, 'hex'), contentType, url: `${ambiente.server}/v1/app-updates/files/${sha256}`, ...(ext ? { fileExtension: `.${ext}` } : {}) };
    };
    Object.assign(process.env, ambienteDoBuild);
    const { exp: expoClient } = requireDoExpo('@expo/config').getConfig(dir, { isPublicConfig: true, skipSDKVersionRequirement: true });
    const createdAt = new Date().toISOString();
    const manifest = JSON.stringify({
      id: randomUUID(), createdAt, runtimeVersion: nativo.runtime,
      launchAsset: descrever(fileMetadata.android.bundle),
      assets: fileMetadata.android.assets.map(({ path, ext }) => descrever(path, ext)),
      metadata: {}, extra: { expoClient },
    });
    await enviar({ kind: 'update', version, runtime: nativo.runtime, createdAt, manifest, manifestSignature: assinar(manifest), files: [...files.values()] }, arquivos);
  } finally {
    rmSync(saida, { recursive: true, force: true });
  }
}

if (comando === 'publicar') await publicar();
else if (comando === 'apk') {
  const body = readFileSync(valor ?? falha('diga o arquivo .apk'));
  const sha256 = hash('sha256', body, 'hex');
  await enviar({ kind: 'apk', version, runtime: nativo.runtime, files: [{ sha256, size: body.length, contentType: 'application/vnd.android.package-archive' }] }, new Map([[sha256, body]]));
} else if (comando === 'minima') {
  if (!/^\d+\.\d+\.\d+$/.test(valor ?? '')) falha('diga a versão mínima, ex.: 0.8.0');
  await enviar({ kind: 'minimum', version: valor }, new Map());
} else if (comando === 'nativo') {
  const impressao = await impressaoNativa();
  if (impressao === nativo.impressao) console.log(`[atualizacao] parte nativa igual à registrada (${nativo.runtime}): basta publicar.`);
  else if (opcoes.includes('--novo')) {
    const runtime = nativo.impressao ? String(Number(nativo.runtime) + 1) : nativo.runtime;
    writeFileSync(join(dir, 'nativo.json'), `${JSON.stringify({ runtime, impressao }, null, 2)}\n`);
    console.log(`[atualizacao] parte nativa ${runtime} registrada: gere o APK.`);
  } else falha('a parte nativa mudou: precisa de APK novo (rode com --novo e gere o APK).');
} else falha('comando: publicar, apk, minima ou nativo');
