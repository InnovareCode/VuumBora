/**
 * Regra pura de `domain/backup-settings.ts` (sem banco): `computeMissing`/`computeHealth`/`parsePage` e
 * a validação dos corpos.
 */
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  backupKeySchema,
  computeHealth,
  computeMissing,
  parsePage,
  saveBackupSettingsSchema,
  saveGoogleCredentialsSchema,
  type BackupGoogleConnectionState,
  type BackupServiceState,
  type BackupSettingsState,
} from '../src/domain/backup-settings.js';

const onlineService: BackupServiceState = { publicKey: 'chave', heartbeatAt: new Date() };
const offlineService: BackupServiceState = { publicKey: null, heartbeatAt: null };
const baseSettings: BackupSettingsState = { enabled: false, alertAfterHours: 36, googleClientId: null, googleClientSecretSealed: null, backupKeySealed: null, activatedAt: null };
const disconnected: BackupGoogleConnectionState = { status: 'disconnected' };
const connected: BackupGoogleConnectionState = { status: 'connected' };

test('computeMissing: tudo faltando no início', () => {
  assert.deepEqual(computeMissing(offlineService, baseSettings, disconnected), ['service', 'google_credentials', 'google_connection', 'key']);
});

test('computeMissing: nada faltando com tudo pronto', () => {
  const settings: BackupSettingsState = { ...baseSettings, googleClientId: 'x', googleClientSecretSealed: 'y', backupKeySealed: 'z' };
  assert.deepEqual(computeMissing(onlineService, settings, connected), []);
});

test('computeHealth: serviço nunca deu sinal -> service_down', () => {
  assert.equal(computeHealth(offlineService, baseSettings, null, new Date()), 'service_down');
});

test('computeHealth: online, nunca fez backup com sucesso -> never', () => {
  assert.equal(computeHealth(onlineService, baseSettings, null, new Date()), 'never');
});

test('computeHealth: online, último sucesso dentro do prazo -> ok', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  const lastSuccess = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  assert.equal(computeHealth(onlineService, baseSettings, lastSuccess, now), 'ok');
});

test('computeHealth: online, último sucesso além de alertAfterHours -> late', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  const lastSuccess = new Date(now.getTime() - 40 * 60 * 60 * 1000); // 40h, alertAfterHours=36
  assert.equal(computeHealth(onlineService, baseSettings, lastSuccess, now), 'late');
});

test('computeHealth: desligado DEPOIS de já ter ativado -> off (mesmo com histórico bom)', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  const settings: BackupSettingsState = { ...baseSettings, enabled: false, activatedAt: new Date('2026-01-01T00:00:00Z') };
  const lastSuccess = new Date(now.getTime() - 60 * 60 * 1000);
  assert.equal(computeHealth(onlineService, settings, lastSuccess, now), 'off');
});

test('computeHealth: nunca ativado, enabled=false (transição/legado) -> NÃO é off, segue o histórico', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  assert.equal(computeHealth(onlineService, baseSettings, null, now), 'never');
});

test('computeHealth: service_down vence qualquer outro estado', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  const settings: BackupSettingsState = { ...baseSettings, enabled: false, activatedAt: new Date('2026-01-01T00:00:00Z') };
  assert.equal(computeHealth(offlineService, settings, now, now), 'service_down');
});

test('parsePage: ausente, zero, negativo ou lixo vira 1; inteiro válido passa', () => {
  assert.equal(parsePage(undefined), 1);
  assert.equal(parsePage('0'), 1);
  assert.equal(parsePage('-3'), 1);
  assert.equal(parsePage('abc'), 1);
  assert.equal(parsePage('3'), 3);
  assert.equal(parsePage(5), 5);
});

test('saveBackupSettingsSchema: hourLocal fora de 0-23 é rejeitado', () => {
  const body = { enabled: true, hourLocal: 24, retentionDays: 14, alertAfterHours: 36, includeDocuments: true, stepUp: { password: 'x', code: '123456' } };
  assert.equal(saveBackupSettingsSchema.safeParse(body).success, false);
});

test('saveBackupSettingsSchema: alertAfterHours abaixo de 25 é rejeitado (§ contrato)', () => {
  const body = { enabled: true, hourLocal: 3, retentionDays: 14, alertAfterHours: 24, includeDocuments: true, stepUp: { password: 'x', code: '123456' } };
  assert.equal(saveBackupSettingsSchema.safeParse(body).success, false);
});

test('saveBackupSettingsSchema: corpo válido passa', () => {
  const body = { enabled: true, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true, stepUp: { password: 'x', code: '123456' } };
  assert.equal(saveBackupSettingsSchema.safeParse(body).success, true);
});

test('saveGoogleCredentialsSchema: client ID fora do formato do Google é rejeitado', () => {
  const body = { clientId: 'nao-eh-um-client-id', stepUp: { password: 'x', code: '123456' } };
  assert.equal(saveGoogleCredentialsSchema.safeParse(body).success, false);
});

test('saveGoogleCredentialsSchema: clientSecret em branco vira "mantém" (undefined), não string vazia', () => {
  const body = { clientId: 'algo.apps.googleusercontent.com', clientSecret: '', stepUp: { password: 'x', code: '123456' } };
  const parsed = saveGoogleCredentialsSchema.parse(body);
  assert.equal(parsed.clientSecret, undefined);
});

test('backupKeySchema: replace ausente vira false', () => {
  const parsed = backupKeySchema.parse({ stepUp: { password: 'x', code: '123456' } });
  assert.equal(parsed.replace, false);
});
