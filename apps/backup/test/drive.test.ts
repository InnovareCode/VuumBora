import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { FakeDriveServer } from './helpers/fake-drive-server.js';
import { uploadBackupToDrive, listDriveDumps, deleteDriveFiles, downloadDriveFile, checkDriveFolder, createFolder, findFolderByName, DriveFailure } from '../src/drive.js';
import { exchangeCodeForTokens, refreshAccessToken, oauthTokenGetter, fetchAccountEmail } from '../src/drive-oauth.js';
import { backupErrorCodeOf } from '../src/drive-error-mapping.js';
import { decidePrune, isBackupFileName } from '../src/policy.js';

let server: FakeDriveServer;

before(async () => {
  server = new FakeDriveServer();
  await server.listen();
});
after(async () => {
  await server.close();
});
beforeEach(() => {
  server.quotaExceeded = false;
});

async function connectedTokenGetter() {
  const refreshToken = server.issueRefreshToken();
  return { refreshToken, getToken: oauthTokenGetter({ clientId: 'cid', clientSecret: 'csecret', refreshToken, endpoints: server.oauthEndpoints() }) };
}

test('drive-oauth: troca code por tokens e confirma e-mail da conta', async () => {
  const tokens = await exchangeCodeForTokens({ clientId: 'cid', clientSecret: 'csecret', code: 'um-codigo', redirectUri: 'https://painel/x', endpoints: server.oauthEndpoints() });
  assert.ok(tokens.accessToken);
  assert.ok(tokens.refreshToken);
  const email = await fetchAccountEmail(tokens.accessToken, server.oauthEndpoints());
  assert.equal(email, server.email);
});

test('drive: cria pasta, sobe um .vbk, aparece na listagem com o tamanho certo', async () => {
  const { getToken } = await connectedTokenGetter();
  const folderId = await createFolder(getToken, 'VuumBora - Copias de seguranca', server.driveEndpoints());
  await checkDriveFolder(getToken, folderId, server.driveEndpoints());

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'drive-test-'));
  const file = path.join(dir, 'vuumbora-20270101T030000Z.vbk');
  const content = Buffer.from('conteudo-cifrado-fingido');
  await fs.writeFile(file, content);

  const { fileId } = await uploadBackupToDrive({ getToken, folderId, file, name: path.basename(file), size: content.length, endpoints: server.driveEndpoints() });
  assert.ok(fileId);

  const list = await listDriveDumps(getToken, folderId, server.driveEndpoints());
  assert.equal(list.length, 1);
  assert.equal(list[0]!.name, 'vuumbora-20270101T030000Z.vbk');
  assert.equal(list[0]!.size, content.length);
  assert.ok(isBackupFileName(list[0]!.name));

  const downloaded = path.join(dir, 'baixado.vbk');
  await downloadDriveFile(getToken, fileId, downloaded, server.driveEndpoints());
  assert.deepEqual(await fs.readFile(downloaded), content);
});

test('drive: busca pasta existente pelo nome (reaproveita em vez de criar outra)', async () => {
  const { getToken } = await connectedTokenGetter();
  const id1 = await createFolder(getToken, 'Pasta Unica Teste', server.driveEndpoints());
  const found = await findFolderByName(getToken, 'Pasta Unica Teste', server.driveEndpoints());
  assert.equal(found, id1);
  const notFound = await findFolderByName(getToken, 'Pasta Que Nao Existe', server.driveEndpoints());
  assert.equal(notFound, null);
});

test('retenção: nunca apaga o mais novo, e deleteDriveFiles realmente remove do Drive', async () => {
  const { getToken } = await connectedTokenGetter();
  const folderId = await createFolder(getToken, 'Retencao Teste', server.driveEndpoints());
  const now = new Date('2027-02-01T00:00:00Z');
  const idNovo = server.seedFile('vuumbora-novo.vbk', folderId, now.toISOString());
  const idVelho = server.seedFile('vuumbora-velho.vbk', folderId, '2027-01-01T00:00:00Z'); // 31 dias

  const listed = await listDriveDumps(getToken, folderId, server.driveEndpoints());
  const toDelete = decidePrune(
    listed.map((f) => ({ id: f.id, createdAt: f.createdAt })),
    { retentionDays: 14, keep: idNovo, now },
  );
  assert.deepEqual(toDelete, [idVelho]);

  const deleted = await deleteDriveFiles(getToken, toDelete, server.driveEndpoints());
  assert.deepEqual(deleted, [idVelho]);
  const after = await listDriveDumps(getToken, folderId, server.driveEndpoints());
  assert.deepEqual(
    after.map((f) => f.id),
    [idNovo],
  );
});

test('token revogado: renovar o acesso falha classificado como "conta desconectada" (google_revoked)', async () => {
  const refreshToken = server.issueRefreshToken();
  server.revoke(refreshToken);
  await assert.rejects(
    refreshAccessToken({ clientId: 'cid', clientSecret: 'csecret', refreshToken, endpoints: server.oauthEndpoints() }),
    (err: unknown) => err instanceof DriveFailure && err.category === 'oauth_disconnected' && backupErrorCodeOf(err) === 'google_revoked',
  );
});

test('sem espaço no Drive: upload falha classificado como google_quota, e nada fica "confirmado"', async () => {
  const { getToken } = await connectedTokenGetter();
  const folderId = await createFolder(getToken, 'Quota Teste', server.driveEndpoints());
  server.quotaExceeded = true;

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'drive-quota-'));
  const file = path.join(dir, 'vuumbora-x.vbk');
  await fs.writeFile(file, Buffer.from('conteudo'));

  await assert.rejects(
    uploadBackupToDrive({ getToken, folderId, file, name: 'vuumbora-x.vbk', size: 8, endpoints: server.driveEndpoints() }),
    (err: unknown) => err instanceof DriveFailure && err.category === 'quota' && backupErrorCodeOf(err) === 'google_quota',
  );
  const list = await listDriveDumps(getToken, folderId, server.driveEndpoints());
  assert.equal(list.length, 0); // nada entrou na pasta
});

test('upload confere o tamanho: Drive relatando tamanho diferente do enviado é recusado (envio "pela metade")', async () => {
  const { getToken } = await connectedTokenGetter();
  const folderId = await createFolder(getToken, 'Confere Tamanho', server.driveEndpoints());
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'drive-size-'));
  const file = path.join(dir, 'vuumbora-x.vbk');
  const content = Buffer.from('conteudo-de-verdade');
  await fs.writeFile(file, content);

  server.corruptSizeOnConfirm = true;
  await assert.rejects(
    uploadBackupToDrive({ getToken, folderId, file, name: 'vuumbora-x.vbk', size: content.length, endpoints: server.driveEndpoints() }),
    (err: unknown) => err instanceof DriveFailure && err.category === 'network' && /pela metade/.test(err.message),
  );
});
