/**
 * Liga a cópia de segurança ao Google Drive do dono, sem instalar nada e sem mostrar segredo na tela.
 *
 * Rodar na máquina do dono:  node scripts/backup/autorizar-google-drive.mjs "<client_secret_....json baixado do Google>"
 *
 * Antes de rodar, copiar a "URL de Ligação Interna" do vuumbora-banco: o comando a lê da área de transferência e confere.
 *
 * 1. Abre o navegador para o dono autorizar (escopo `drive.file`: só os arquivos que esta cópia criar, nada mais do Drive).
 * 2. Copia para a área de transferência TODAS as variáveis do serviço `vuumbora-backup`, para colar de uma vez.
 * 3. Copia, em separado, a frase que abre as cópias: ela precisa ficar guardada FORA do servidor.
 *
 * Nada é gravado em disco. Ver docs/backup-e-restauracao.md, seção 5.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const REMOTE = 'RCLONE_CONFIG_DESTINO';

/** O JSON que o Google entrega para um cliente do tipo "App para computador". */
export function readClient(json) {
  const installed = JSON.parse(json).installed;
  if (!installed?.client_id || !installed?.client_secret) {
    throw new Error('Este arquivo não é de um cliente do tipo "App para computador".');
  }
  return { id: installed.client_id, secret: installed.client_secret };
}

/** Token no formato do rclone. Nasce vencido de propósito: o primeiro uso já prova que a renovação funciona. */
export function rcloneToken(reply) {
  if (!reply.refresh_token) throw new Error('O Google não devolveu a autorização permanente. Rode de novo.');
  if (!String(reply.scope ?? '').split(' ').includes(SCOPE)) throw new Error('A permissão do Drive não foi marcada na tela do Google. Rode de novo.');
  return JSON.stringify({ access_token: reply.access_token, token_type: 'Bearer', refresh_token: reply.refresh_token, expiry: '2020-01-01T00:00:00Z' });
}

/** Só a conta dona lê o banco inteiro; com o papel restrito da API a cópia falharia. As mensagens nunca repetem o valor. */
export function ownerDatabaseUrl(text) {
  const value = String(text ?? '').trim();
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !/^postgres(ql)?:$/.test(url.protocol) || !url.password) {
    throw new Error('A área de transferência não tem a conexão do banco. Copie o campo "URL de Ligação Interna" do vuumbora-banco e rode de novo.');
  }
  if (url.username === 'vuumbora_api') {
    throw new Error('Esta é a conexão do sistema, que não lê o banco inteiro. Copie a do vuumbora-banco, aba Credenciais, campo "URL de Ligação Interna", e rode de novo.');
  }
  return value;
}

export function serviceEnv(databaseUrl, client, token, passphrase) {
  return [
    `DATABASE_URL=${databaseUrl}`,
    `BACKUP_PASSPHRASE=${passphrase}`,
    'BACKUP_ON_START=1',
    'RCLONE_REMOTE=destino:vuumbora-backups/postgres',
    `${REMOTE}_TYPE=drive`,
    `${REMOTE}_SCOPE=drive.file`,
    `${REMOTE}_USE_TRASH=false`,
    `${REMOTE}_CLIENT_ID=${client.id}`,
    `${REMOTE}_CLIENT_SECRET=${client.secret}`,
    `${REMOTE}_TOKEN=${token}`,
  ].join('\n');
}

export async function authorize(client, openBrowser, endpoints = { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' }) {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const redirect = `http://127.0.0.1:${server.address().port}`;
  try {
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Passaram 10 minutos sem autorização. Rode de novo.')), 600_000);
      server.on('request', (request, response) => {
        const query = new URL(request.url, redirect).searchParams;
        if (query.get('state') !== state) {
          response.writeHead(404).end();
          return;
        }
        clearTimeout(timer);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
        response.end(query.has('code') ? '<h1>Autorizado. Pode fechar esta aba e voltar ao terminal.</h1>' : '<h1>Não autorizado. Volte ao terminal.</h1>');
        if (query.has('code')) resolve(query.get('code'));
        else reject(new Error('A autorização foi recusada na tela do Google.'));
      });
    });
    openBrowser(`${endpoints.auth}?${new URLSearchParams({
      client_id: client.id,
      redirect_uri: redirect,
      response_type: 'code',
      scope: SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })}`);
    const code = await answer;
    const reply = await fetch(endpoints.token, {
      method: 'POST',
      body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirect }),
    });
    const body = await reply.json();
    if (!reply.ok) throw new Error(`O Google recusou a troca do código (${body.error ?? reply.status}).`);
    return rcloneToken(body);
  } finally {
    server.close();
  }
}

function copy(text) {
  const done = spawnSync('powershell', ['-NoProfile', '-Command', '[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())'], { input: text });
  if (done.status !== 0) throw new Error('Não consegui copiar para a área de transferência.');
}

function paste() {
  return spawnSync('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Out.Write((Get-Clipboard -Raw))']).stdout.toString();
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Informe o arquivo client_secret_....json baixado do Google.');
  const client = readClient(readFileSync(file, 'utf8'));
  const databaseUrl = ownerDatabaseUrl(paste());
  console.log('Conexão do banco conferida.');
  console.log('Abrindo o navegador. Entre com a conta Google que vai guardar as cópias e autorize.');
  const token = await authorize(client, (url) => spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref());
  const passphrase = randomBytes(32).toString('base64url');
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  copy(serviceEnv(databaseUrl, client, token, passphrase));
  await ask.question('\n1 de 2: variáveis copiadas. Na aba Ambiente do vuumbora-backup, apague tudo, cole e clique em Guardar. Só depois volte aqui e aperte Enter.');
  copy(passphrase);
  await ask.question('\n2 de 2: a frase que abre as cópias está copiada. Guarde no seu gerenciador de senhas. Sem ela, as cópias não abrem. Aperte Enter.');
  copy(' ');
  ask.close();
  console.log('\nPronto. A área de transferência foi limpa.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  });
}
