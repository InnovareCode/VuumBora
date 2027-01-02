import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { authorize, ownerDatabaseUrl, rcloneToken, readClient, SCOPE, serviceEnv } from '../backup/autorizar-google-drive.mjs';

const client = { id: 'id-de-teste', secret: 'segredo-de-teste' };

/** Google de mentira: guarda o que recebeu na troca do código. */
async function fakeGoogle(reply) {
  const received = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    received.push(new URLSearchParams(body));
    response.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(reply.body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { received, close: () => server.close(), endpoints: { auth: 'https://google.invalid/auth', token: `http://127.0.0.1:${server.address().port}/token` } };
}

test('pede só o acesso aos arquivos que criar, confere o state e troca o código com PKCE', async () => {
  const google = await fakeGoogle({ body: { access_token: 'a', refresh_token: 'r', scope: SCOPE } });
  let asked;
  const token = await authorize(client, async (url) => {
    asked = new URL(url).searchParams;
    const back = asked.get('redirect_uri');
    assert.equal((await fetch(`${back}/?code=intruso&state=errado`)).status, 404);
    await fetch(`${back}/?code=certo&state=${asked.get('state')}`);
  }, google.endpoints);
  google.close();
  assert.equal(asked.get('scope'), SCOPE);
  assert.equal(asked.get('access_type'), 'offline');
  assert.equal(google.received.length, 1);
  assert.equal(google.received[0].get('code'), 'certo');
  assert.equal(createHash('sha256').update(google.received[0].get('code_verifier')).digest('base64url'), asked.get('code_challenge'));
  assert.equal(JSON.parse(token).refresh_token, 'r');
});

test('recusa na tela, erro do Google, falta da permissão ou da autorização permanente param com mensagem', async () => {
  const google = await fakeGoogle({ status: 400, body: { error: 'invalid_grant' } });
  const answer = (query) => (url) => {
    const asked = new URL(url).searchParams;
    void fetch(`${asked.get('redirect_uri')}/?${query}&state=${asked.get('state')}`);
  };
  await assert.rejects(authorize(client, answer('error=access_denied'), google.endpoints), /recusada/);
  await assert.rejects(authorize(client, answer('code=x'), google.endpoints), /invalid_grant/);
  google.close();
  assert.throws(() => rcloneToken({ access_token: 'a', scope: SCOPE }), /permanente/);
  assert.throws(() => rcloneToken({ access_token: 'a', refresh_token: 'r', scope: 'openid' }), /não foi marcada/);
});

test('variáveis: uma por linha, cifra sempre presente e destino no Drive', () => {
  const lines = serviceEnv('postgres://u:p@h:5432/b', client, rcloneToken({ access_token: 'a', refresh_token: 'r', scope: SCOPE }), 'frase').split('\n');
  assert.ok(lines.every((line) => /^[A-Z_]+=.+$/.test(line)));
  assert.ok(lines.includes('DATABASE_URL=postgres://u:p@h:5432/b'));
  assert.ok(lines.includes('BACKUP_PASSPHRASE=frase'));
  assert.ok(lines.includes('RCLONE_CONFIG_DESTINO_SCOPE=drive.file'));
});

test('conexão do banco: aceita a da conta dona, recusa a do sistema e qualquer outra coisa, sem repetir o valor', () => {
  const owner = 'postgres://postgres:senha@banco:5432/vuumbora?sslmode=disable';
  assert.equal(ownerDatabaseUrl(` ${owner}\r\n`), owner);
  assert.throws(() => ownerDatabaseUrl('postgres://vuumbora_api:segredo@banco:5432/vuumbora'), (e) => /conexão do sistema/.test(e.message) && !e.message.includes('segredo'));
  for (const other of ['', 'texto', 'https://a:b@c', 'postgres://postgres@banco/vuumbora']) assert.throws(() => ownerDatabaseUrl(other), /não tem a conexão/);
});

test('só aceita cliente do tipo "App para computador"', () => {
  assert.deepEqual(readClient(JSON.stringify({ installed: { client_id: 'i', client_secret: 's' } })), { id: 'i', secret: 's' });
  assert.throws(() => readClient(JSON.stringify({ web: { client_id: 'i', client_secret: 's' } })), /App para computador/);
});
