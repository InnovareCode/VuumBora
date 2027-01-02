import './helpers/setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { makeTestPool, resetBackupTables, seedTestAdmin, setupSignedBackupSettings, testSigningKey, TEST_SERVER_MASTER_KEY_RAW } from './helpers/db.js';
import { FakeDriveServer } from './helpers/fake-drive-server.js';
import { pool } from '../src/db.js';
import { generateServiceKeyPair, seal, keyIdOf } from '../src/sealed-box.js';
import { computeConnectMac, computeSettingsMac, deriveSigningKey, signerFingerprint } from '../src/backup-signature.js';
import { createFolder } from '../src/drive.js';
import { keyFingerprint } from '../src/backup-crypto.js';
import { publishIdentity } from '../src/heartbeat.js';
import { recoverOnBoot, cleanupStaleScratchDirs } from '../src/recovery.js';
import { schedulerTick } from '../src/scheduler.js';
import { processNextRequest } from '../src/requests.js';
import { ensureTrustedSettings, loadTrustStore, SettingsUntrustedError, type TrustStore } from '../src/trust-store.js';
import { loadTrustedSettings, observeSettings } from '../src/settings-watch.js';
import { loadSettings, openServerMasterKeyRaw, settingsMacFieldsOf } from '../src/context.js';

const testPool = makeTestPool();
let server: FakeDriveServer;
let adminId: string;
const tempDirs: string[] = [];

before(async () => {
  server = new FakeDriveServer();
  await server.listen();
  adminId = await seedTestAdmin(testPool);
});
after(async () => {
  await server.close();
  await testPool.end();
  await pool.end();
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
});
beforeEach(async () => {
  await resetBackupTables(testPool);
});

async function seedIdentity() {
  const identity = generateServiceKeyPair();
  await publishIdentity({ ...identity, keyId: keyIdOf(identity.publicKey) }, testPool);
  return identity;
}

/** Serviço configurado com a impressão da chave de teste + pasta própria para `.settings-version`. */
async function freshTrust(): Promise<{ trust: TrustStore; backupsDir: string }> {
  const backupsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vuumbora-trust-test-'));
  tempDirs.push(backupsDir);
  return { trust: await loadTrustStore(backupsDir, signerFingerprint(testSigningKey())), backupsDir };
}

test('recovery: pedido e execução presos em "running" são recuperados no boot (não ficam presos)', async () => {
  await testPool.query(`INSERT INTO backup_requests (id, kind, status, started_at, requested_by) VALUES (gen_random_uuid(), 'run', 'running', now() - interval '5 minutes', $1)`, [adminId]);
  await testPool.query(`INSERT INTO backup_runs (kind, trigger, status, started_at) VALUES ('copy', 'scheduled', 'running', now() - interval '5 minutes')`);

  const result = await recoverOnBoot(testPool);
  assert.equal(result.requests, 1);
  assert.equal(result.runs, 1);

  const { rows: reqs } = await testPool.query(`SELECT status, error_code FROM backup_requests`);
  assert.equal(reqs[0].status, 'failed');
  assert.equal(reqs[0].error_code, 'unknown');
  const { rows: runs } = await testPool.query(`SELECT status, error_code FROM backup_runs`);
  assert.equal(runs[0].status, 'failed');
});

test('boot: limpa sobras de workDir (vuumbora-backup-*/vuumbora-verify-*) de os.tmpdir(), sem mexer no resto', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'vuumbora-scratch-cleanup-test-'));
  tempDirs.push(base);
  const sobraCopia = path.join(base, 'vuumbora-backup-abc123');
  const sobraVerify = path.join(base, 'vuumbora-verify-def456');
  const outraCoisa = path.join(base, 'nada-a-ver-com-isso');
  await fs.mkdir(sobraCopia, { recursive: true });
  await fs.writeFile(path.join(sobraCopia, 'banco.dump'), 'lixo-de-dump-deixado-por-processo-morto');
  await fs.mkdir(sobraVerify, { recursive: true });
  await fs.mkdir(outraCoisa, { recursive: true });

  const cleaned = await cleanupStaleScratchDirs(base);
  assert.equal(cleaned, 2);

  const remaining = await fs.readdir(base);
  assert.deepEqual(remaining.sort(), ['nada-a-ver-com-isso']);
});

test('transição: sem nada configurado (nunca ativado) => modo "legacy", nunca "none"', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  const result = await schedulerTick({ identity, trust, backupsDir, driveEndpoints: server.driveEndpoints(), oauthEndpoints: server.oauthEndpoints() });
  assert.equal(result.mode, 'legacy');
});

test('transição: já ativou um dia e o dono desligou => modo "none", nenhuma linha em backup_runs', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  await testPool.query(`UPDATE backup_settings SET activated_at = now() - interval '10 days', enabled = false WHERE id = 1`);
  const result = await schedulerTick({ identity, trust, backupsDir, now: new Date(), driveEndpoints: server.driveEndpoints(), oauthEndpoints: server.oauthEndpoints() });
  assert.equal(result.mode, 'none');
  const { rows } = await testPool.query(`SELECT count(*)::int AS c FROM backup_runs`);
  assert.equal(rows[0].c, 0);
});

test('transição: tudo configurado e ligado => modo "new", copia de verdade sobe pro Drive (falso) e fica lá', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  const folder = await createFolder(async () => 'seed-token', 'Pasta de Teste', server.driveEndpoints());
  const refreshToken = server.issueRefreshToken();
  const key9 = Buffer.alloc(32, 9);
  await setupSignedBackupSettings(testPool, identity, {
    googleClientId: 'client-id-teste',
    googleClientSecret: 'segredo-do-cliente',
    backupKey: key9,
    backupKeyFingerprint: keyFingerprint(key9),
  });
  await testPool.query(`UPDATE backup_settings SET enabled = true WHERE id = 1`);
  await testPool.query(`UPDATE backup_google_connection SET email = $1, refresh_token_sealed = $2, folder_id = $3, connected_at = now(), status = 'connected' WHERE id = 1`, [
    'dono@exemplo.com',
    seal('google_refresh_token', refreshToken, identity.publicKey),
    folder,
  ]);

  const now = new Date('2027-01-02T06:05:00.000Z'); // 06:00 UTC = 03:00 Brasília = hourLocal padrão (3)
  const result = await schedulerTick({ identity, trust, backupsDir, now, driveEndpoints: server.driveEndpoints(), oauthEndpoints: server.oauthEndpoints() });
  assert.equal(result.mode, 'new');
  assert.equal(result.ranCopy, true);

  const { rows: runs } = await testPool.query(`SELECT * FROM backup_runs WHERE kind = 'copy' ORDER BY started_at DESC LIMIT 1`);
  assert.equal(runs[0].status, 'success');
  assert.ok(runs[0].file_name?.startsWith('vuumbora-'));
  assert.ok(Number(runs[0].size_bytes) > 0);

  const filesOnDrive = server.listFiles().filter((f) => f.parents.includes(folder));
  assert.equal(filesOnDrive.length, 1);
  assert.equal(filesOnDrive[0]!.name, runs[0].file_name);
});

test('transição: mesma janela do dia não roda a cópia nova de novo (sem duplicar)', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  const folder = await createFolder(async () => 'seed-token', 'Pasta 2', server.driveEndpoints());
  const refreshToken = server.issueRefreshToken();
  const key3 = Buffer.alloc(32, 3);
  await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id', googleClientSecret: 'segredo', backupKey: key3, backupKeyFingerprint: keyFingerprint(key3) });
  await testPool.query(`UPDATE backup_settings SET enabled = true WHERE id = 1`);
  await testPool.query(`UPDATE backup_google_connection SET email = $1, refresh_token_sealed = $2, folder_id = $3, connected_at = now(), status = 'connected' WHERE id = 1`, [
    'dono@exemplo.com',
    seal('google_refresh_token', refreshToken, identity.publicKey),
    folder,
  ]);

  const now1 = new Date('2027-01-02T06:05:00.000Z');
  const r1 = await schedulerTick({ identity, trust, backupsDir, now: now1, driveEndpoints: server.driveEndpoints(), oauthEndpoints: server.oauthEndpoints() });
  assert.equal(r1.ranCopy, true);

  // "Reinício" simulado: outra chamada de schedulerTick minutos depois, dentro da MESMA janela.
  const now2 = new Date('2027-01-02T06:09:00.000Z');
  const r2 = await schedulerTick({ identity, trust, backupsDir, now: now2, driveEndpoints: server.driveEndpoints(), oauthEndpoints: server.oauthEndpoints() });
  assert.equal(r2.ranCopy, false);

  const { rows } = await testPool.query(`SELECT count(*)::int AS c FROM backup_runs WHERE kind = 'copy' AND trigger = 'scheduled'`);
  assert.equal(rows[0].c, 1); // só UMA cópia no dia, mesmo chamando o tick de novo
});

test('requests: pedido "run" processado end-to-end (fila -> cópia -> Drive -> done)', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  const folder = await createFolder(async () => 'seed-token', 'Pasta Run', server.driveEndpoints());
  const refreshToken = server.issueRefreshToken();
  const key5 = Buffer.alloc(32, 5);
  await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id', googleClientSecret: 'segredo', backupKey: key5, backupKeyFingerprint: keyFingerprint(key5) });
  await testPool.query(`UPDATE backup_settings SET enabled = true WHERE id = 1`);
  await testPool.query(`UPDATE backup_google_connection SET email = $1, refresh_token_sealed = $2, folder_id = $3, connected_at = now(), status = 'connected' WHERE id = 1`, [
    'dono@exemplo.com',
    seal('google_refresh_token', refreshToken, identity.publicKey),
    folder,
  ]);
  await testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1)`, [adminId]);

  const processed = await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() });
  assert.equal(processed, true);

  const { rows } = await testPool.query(`SELECT status, result FROM backup_requests`);
  assert.equal(rows[0].status, 'done');
  assert.ok(rows[0].result.fileName?.startsWith('vuumbora-'));

  // "Atualizar lista" não pode apagar a impressão digital (a cópia viraria "sem chave" na tela) e tira
  // do catálogo o arquivo que alguém apagou direto no Drive.
  await testPool.query(`INSERT INTO backup_files (drive_id, name, created_at) VALUES ('apagado-no-drive', 'vuumbora-sumiu.vbk', now())`);
  await testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('refresh_files', $1)`, [adminId]);
  await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() });
  const { rows: files } = await testPool.query(`SELECT name, key_fingerprint FROM backup_files`);
  assert.deepEqual(files, [{ name: rows[0].result.fileName, key_fingerprint: keyFingerprint(key5) }]);

  const noMore = await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() });
  assert.equal(noMore, false); // fila vazia agora
});

test('backup_requests: índice único recusa um segundo pedido aberto do mesmo "kind" (serviço nunca vê dois "run" juntos)', async () => {
  await testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1)`, [adminId]);
  await assert.rejects(
    testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1)`, [adminId]),
    (error: unknown) => (error as { code?: string }).code === '23505',
  );
  // Outro "kind" ao mesmo tempo não tem problema (a trava é por kind, não global).
  await testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('verify', $1)`, [adminId]);
});

test('backup_files: apagar o catálogo de um arquivo antigo (retenção) não trava — o pedido que apontava pra ele some pra NULL (ON DELETE SET NULL)', async () => {
  const { rows: fileRows } = await testPool.query<{ id: string }>(
    `INSERT INTO backup_files (drive_id, name, created_at) VALUES ('drive-arquivo-antigo', 'vuumbora-antigo.vbk', now() - interval '30 days') RETURNING id`,
  );
  void fileRows;
  await testPool.query(`INSERT INTO backup_requests (kind, file_id, requested_by) VALUES ('verify', 'drive-arquivo-antigo', $1)`, [adminId]);

  // Simula a retenção apagando o catálogo do arquivo antigo (o mesmo que copy-pipeline.ts faz via deleteDriveFilesByDriveId).
  await testPool.query(`DELETE FROM backup_files WHERE drive_id = 'drive-arquivo-antigo'`);

  const { rows } = await testPool.query<{ file_id: string | null }>(`SELECT file_id FROM backup_requests WHERE kind = 'verify'`);
  assert.equal(rows[0]!.file_id, null);
});

test('requests: pedido "connect" abre o código lacrado, conecta e grava o refresh token lacrado de volta', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id-connect', googleClientSecret: 'segredo-connect' });
  const code = 'codigo-qualquer';
  const redirectUri = 'https://painel/settings/backup';
  const mac = computeConnectMac(testSigningKey(), { code, redirectUri, requestedBy: adminId });
  const payload = seal('google_code', JSON.stringify({ code, redirectUri, mac }), identity.publicKey);
  await testPool.query(`INSERT INTO backup_requests (kind, payload_sealed, requested_by) VALUES ('connect', $1, $2)`, [payload, adminId]);

  const processed = await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() });
  assert.equal(processed, true);

  const { rows } = await testPool.query(`SELECT status, result FROM backup_requests`);
  assert.equal(rows[0].status, 'done');
  assert.equal(rows[0].result.email, server.email);

  const { rows: connRows } = await testPool.query(`SELECT status, folder_id, refresh_token_sealed FROM backup_google_connection WHERE id = 1`);
  assert.equal(connRows[0].status, 'connected');
  assert.ok(connRows[0].folder_id);
  assert.ok(connRows[0].refresh_token_sealed?.startsWith('v1.'));

  // Item 2 do contrato: `connect` NUNCA grava `activated_at` — só a API, ao LIGAR o automático. Conectado +
  // com chave + `enabled=false` (o padrão da semente) tem de continuar "legacy", nunca virar "new" sozinho.
  const settingsRow = (await testPool.query(`SELECT activated_at, enabled FROM backup_settings WHERE id = 1`)).rows[0];
  assert.equal(settingsRow.activated_at, null);
  assert.equal(settingsRow.enabled, false);
});

test('requests: pedido "connect" SEM mac válido é recusado (settings_untrusted) — payload forjado como o papel vuumbora_api conseguiria', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id-connect', googleClientSecret: 'segredo-connect' });
  // Um atacante com só o papel vuumbora_api lacra à vontade (a chave pública é legível) mas não tem a
  // chave de assinatura — o melhor que consegue é um payload SEM `mac`, ou com um `mac` qualquer.
  const payloadSemMac = seal('google_code', JSON.stringify({ code: 'codigo-forjado', redirectUri: 'https://painel/settings/backup' }), identity.publicKey);
  await testPool.query(`INSERT INTO backup_requests (kind, payload_sealed, requested_by) VALUES ('connect', $1, $2)`, [payloadSemMac, adminId]);

  const processed = await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() });
  assert.equal(processed, true);

  const { rows } = await testPool.query(`SELECT status, error_code FROM backup_requests`);
  assert.equal(rows[0].status, 'failed');
  assert.equal(rows[0].error_code, 'settings_untrusted');

  const { rows: connRows } = await testPool.query(`SELECT status FROM backup_google_connection WHERE id = 1`);
  assert.equal(connRows[0].status, 'disconnected'); // nunca chegou a trocar o código por token nenhum
});

test('assinatura: trocar backup_key_sealed direto no banco (como o papel vuumbora_api conseguiria) derruba o settings_mac e recusa a chave', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  const folder = await createFolder(async () => 'seed-token', 'Pasta Ataque 1', server.driveEndpoints());
  const refreshToken = server.issueRefreshToken();
  const keyOriginal = Buffer.alloc(32, 7);
  await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id', googleClientSecret: 'segredo', backupKey: keyOriginal, backupKeyFingerprint: keyFingerprint(keyOriginal) });
  await testPool.query(`UPDATE backup_google_connection SET email = $1, refresh_token_sealed = $2, folder_id = $3, connected_at = now(), status = 'connected' WHERE id = 1`, [
    'dono@exemplo.com',
    seal('google_refresh_token', refreshToken, identity.publicKey),
    folder,
  ]);

  // 1ª rodada: linha legítima funciona.
  await testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1)`, [adminId]);
  assert.equal(await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() }), true);
  assert.equal((await testPool.query(`SELECT status FROM backup_requests ORDER BY requested_at DESC LIMIT 1`)).rows[0].status, 'done');

  // "Ataque": troca SÓ backup_key_sealed (papel vuumbora_api tem UPDATE na tabela inteira) por uma chave
  // nova, lacrada com a MESMA chave pública (legível) do serviço — sem recalcular settings_mac, porque
  // quem só tem o papel vuumbora_api não tem a chave de assinatura para fazer isso corretamente.
  const keyForjada = Buffer.alloc(32, 99);
  await testPool.query(`UPDATE backup_settings SET backup_key_sealed = $1, backup_key_fingerprint = $2 WHERE id = 1`, [
    seal('backup_key', keyForjada.toString('base64url'), identity.publicKey),
    keyFingerprint(keyForjada),
  ]);

  await testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1)`, [adminId]);
  assert.equal(await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() }), true);
  const { rows } = await testPool.query(`SELECT status, error_code FROM backup_requests ORDER BY requested_at DESC LIMIT 1`);
  assert.equal(rows[0].status, 'failed');
  assert.equal(rows[0].error_code, 'settings_untrusted'); // NUNCA abre a chave forjada como se fosse válida
});

/** Linha inteira inventada por quem só escreve no banco: chave mestra própria, assinada sem erro com ela. */
async function forgeSelfConsistentSettings(identity: Awaited<ReturnType<typeof seedIdentity>>): Promise<Buffer> {
  const key = Buffer.alloc(32, 66);
  await setupSignedBackupSettings(testPool, identity, {
    googleClientId: 'client-do-invasor', googleClientSecret: 'segredo', backupKey: key, backupKeyFingerprint: keyFingerprint(key),
    serverMasterKeyRaw: 'segredo-que-so-o-invasor-conhece', settingsVersion: '999999999999999',
  });
  return deriveSigningKey('segredo-que-so-o-invasor-conhece');
}

async function lastRequest(): Promise<{ status: string; error_code: string | null }> {
  return (await testPool.query(`SELECT status, error_code FROM backup_requests ORDER BY requested_at DESC LIMIT 1`)).rows[0];
}

test('assinatura: serviço NOVO (nada aceito ainda) recusa linha e connect assinados por outra chave', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  const forgedKey = await forgeSelfConsistentSettings(identity);
  const fields = { code: 'codigo-do-invasor', redirectUri: 'https://painel/settings/backup', requestedBy: adminId };
  const payload = seal('google_code', JSON.stringify({ code: fields.code, redirectUri: fields.redirectUri, mac: computeConnectMac(forgedKey, fields) }), identity.publicKey);
  await testPool.query(`INSERT INTO backup_requests (kind, payload_sealed, requested_by) VALUES ('connect', $1, $2)`, [payload, adminId]);
  assert.equal(await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() }), true);
  assert.deepEqual(await lastRequest(), { status: 'failed', error_code: 'settings_untrusted' });
  assert.equal((await testPool.query(`SELECT status FROM backup_google_connection WHERE id = 1`)).rows[0].status, 'disconnected');
  await assert.rejects(fs.stat(path.join(backupsDir, '.settings-version')), { code: 'ENOENT' }); // a recusada não deixa rastro
});

test('assinatura: sem BACKUP_SIGNER_FINGERPRINT (ou inválida) até a linha legítima é recusada', async () => {
  const identity = await seedIdentity();
  for (const configured of [null, 'abc']) {
    const { backupsDir } = await freshTrust();
    const trust = await loadTrustStore(backupsDir, configured);
    await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id', googleClientSecret: 'segredo' });
    await testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('disconnect', $1)`, [adminId]);
    await processNextRequest(identity, trust, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() });
    assert.deepEqual(await lastRequest(), { status: 'failed', error_code: 'settings_untrusted' });
  }
});

test('assinatura: linha antiga legítima não volta depois da troca — vista só pelo laço do agendador, e mesmo após reiniciar', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  const cols = 'google_client_id, google_client_secret_sealed, backup_key_sealed, backup_key_fingerprint, server_master_key_sealed, settings_mac, settings_version';
  const save = async (fill: number, settingsVersion: string) => {
    const key = Buffer.alloc(32, fill);
    await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id', googleClientSecret: 'segredo', backupKey: key, backupKeyFingerprint: keyFingerprint(key), settingsVersion });
  };
  await save(21, '1000');
  const old = (await testPool.query(`SELECT ${cols} FROM backup_settings WHERE id = 1`)).rows[0];
  await save(22, '2000');
  await testPool.query(`UPDATE backup_settings SET activated_at = now() WHERE id = 1`); // modo 'none': nem cópia nova, nem antiga
  await schedulerTick({ identity, trust, backupsDir, driveEndpoints: server.driveEndpoints(), oauthEndpoints: server.oauthEndpoints() });
  assert.equal(trust.lastVersion, 2000n); // basta o laço de 15 s enxergar a troca, sem pedido nenhum

  await testPool.query(`UPDATE backup_settings SET (${cols}) = ($1,$2,$3,$4,$5,$6,$7) WHERE id = 1`, Object.values(old));
  const restarted = await loadTrustStore(backupsDir, trust.signerFingerprint);
  for (const store of [trust, restarted]) {
    await testPool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('disconnect', $1)`, [adminId]);
    await processNextRequest(identity, store, backupsDir, { drive: server.driveEndpoints(), oauth: server.oauthEndpoints() });
    assert.deepEqual(await lastRequest(), { status: 'failed', error_code: 'settings_untrusted' });
  }
});

test('assinatura: conferências simultâneas não fazem o registro andar para trás', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  const rows: Awaited<ReturnType<typeof loadSettings>>[] = [];
  for (const settingsVersion of ['1000', '2000']) {
    await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id', googleClientSecret: 'segredo', settingsVersion });
    rows.push(await loadSettings());
  }
  const check = (row: (typeof rows)[number]) => ensureTrustedSettings(trust, backupsDir, row.settings_mac, settingsMacFieldsOf(row), () => openServerMasterKeyRaw(row, identity));
  const [newer, older] = await Promise.allSettled([check(rows[1]!), check(rows[0]!)]);
  assert.equal(newer.status, 'fulfilled');
  assert.equal(older.status, 'rejected');
  assert.equal(trust.lastVersion, 2000n);
  assert.equal(await fs.readFile(path.join(backupsDir, '.settings-version'), 'utf8'), '2000');
});

test('assinatura: salvar no painel no meio da leitura não vira recusa; linha parada na versão antiga vira', async () => {
  const identity = await seedIdentity();
  const { trust, backupsDir } = await freshTrust();
  await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id', googleClientSecret: 'segredo', settingsVersion: '1000' });
  const old = await loadSettings();
  await setupSignedBackupSettings(testPool, identity, { googleClientId: 'client-id', googleClientSecret: 'segredo', settingsVersion: '2000' });
  await observeSettings(identity, trust, backupsDir); // o laço curto viu a nova antes
  assert.equal(trust.lastVersion, 2000n);

  const reads = [old, await loadSettings()];
  const { settingsRow } = await loadTrustedSettings(identity, trust, backupsDir, async () => reads.shift()!);
  assert.equal(String(settingsRow.settings_version), '2000');

  await assert.rejects(loadTrustedSettings(identity, trust, backupsDir, async () => old), SettingsUntrustedError);
});
