import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  missingPieces,
  decideMode,
  isNewCopyDue,
  isLegacyDue,
  isVerifyDue,
  backupFileName,
  isBackupFileName,
  decidePrune,
  isStaleRunning,
  countTablesWithData,
  pgEnvFromUrl,
  truncateErrorDetail,
  type SettingsFields,
  type GoogleConnectionFields,
} from '../src/policy.js';

const baseSettings: SettingsFields = {
  enabled: false,
  hourLocal: 3,
  retentionDays: 14,
  includeDocuments: true,
  googleClientId: null,
  googleClientSecretSealed: null,
  backupKeySealed: null,
  activatedAt: null,
};
const disconnected: GoogleConnectionFields = { status: 'disconnected', refreshTokenSealed: null, folderId: null };
const connected: GoogleConnectionFields = { status: 'connected', refreshTokenSealed: 'v1.sealed', folderId: 'folder123' };

test('missingPieces: tudo vazio lista os três', () => {
  assert.deepEqual(missingPieces(baseSettings, disconnected), ['google_credentials', 'google_connection', 'key']);
});

test('missingPieces: tudo preenchido não falta nada', () => {
  const settings: SettingsFields = { ...baseSettings, googleClientId: 'id', googleClientSecretSealed: 'v1.x', backupKeySealed: 'v1.y' };
  assert.deepEqual(missingPieces(settings, connected), []);
});

test('decideMode: nunca ativado e desligado => legado (nunca "none")', () => {
  assert.deepEqual(decideMode(baseSettings, disconnected).mode, 'legacy');
});

test('decideMode: incompleto mesmo com enabled=true => legado', () => {
  const settings: SettingsFields = { ...baseSettings, enabled: true };
  assert.equal(decideMode(settings, disconnected).mode, 'legacy');
});

test('decideMode: completo e ligado => novo', () => {
  const settings: SettingsFields = { ...baseSettings, enabled: true, googleClientId: 'id', googleClientSecretSealed: 'v1.x', backupKeySealed: 'v1.y' };
  assert.equal(decideMode(settings, connected).mode, 'new');
});

test('decideMode: já ativou um dia e o dono desligou => nenhuma rotina', () => {
  const settings: SettingsFields = {
    ...baseSettings,
    enabled: false,
    activatedAt: new Date('2027-01-01T00:00:00Z'),
    googleClientId: 'id',
    googleClientSecretSealed: 'v1.x',
    backupKeySealed: 'v1.y',
  };
  assert.equal(decideMode(settings, connected).mode, 'none');
});

test('decideMode: conectado, com chave, mas DESLIGADO e NUNCA ativado pelo painel => legado (a rotina antiga continua)', () => {
  // `connect` (apps/backup/src/requests.ts) não grava mais `activated_at` — só a API grava, ao LIGAR o
  // automático (item 2 do contrato). Por isso "tudo pronto, enabled=false, activatedAt=null" tem de cair
  // em "legacy", nunca em "none" (que é reservado a quem já ativou um dia e desligou de propósito).
  const settings: SettingsFields = {
    ...baseSettings,
    enabled: false,
    activatedAt: null,
    googleClientId: 'id',
    googleClientSecretSealed: 'v1.x',
    backupKeySealed: 'v1.y',
  };
  assert.equal(decideMode(settings, connected).mode, 'legacy');
});

test('isNewCopyDue: logo após o horário marcado, sem tentativa antes, está devido', () => {
  const now = new Date('2027-01-02T06:05:00Z'); // hourLocal=3 (Brasília) => 06:00 UTC
  assert.equal(isNewCopyDue({ hourLocal: 3 }, now, null), true);
});

test('isNewCopyDue: já tentou nesta janela hoje, não está mais devido', () => {
  const now = new Date('2027-01-02T06:05:00Z');
  const already = new Date('2027-01-02T06:01:00Z');
  assert.equal(isNewCopyDue({ hourLocal: 3 }, now, already), false);
});

test('isNewCopyDue: tentativa foi ONTEM na mesma janela, hoje está devido de novo', () => {
  const now = new Date('2027-01-02T06:05:00Z');
  const yesterday = new Date('2027-01-01T06:01:00Z');
  assert.equal(isNewCopyDue({ hourLocal: 3 }, now, yesterday), true);
});

test('isNewCopyDue: passou da folga de recuperação (12h), não tenta mais hoje', () => {
  const now = new Date('2027-01-02T19:00:01Z'); // 13h depois das 06:00 UTC
  assert.equal(isNewCopyDue({ hourLocal: 3 }, now, null), false);
});

test('isLegacyDue: mesma regra, hora fixa 06:00 UTC', () => {
  const now = new Date('2027-01-02T06:05:00Z');
  assert.equal(isLegacyDue(now, null), true);
  assert.equal(isLegacyDue(now, new Date('2027-01-02T06:01:00Z')), false);
});

test('isVerifyDue: nunca verificou é devido; há 6 dias não; há 8 dias sim', () => {
  const now = new Date('2027-01-08T00:00:00Z');
  assert.equal(isVerifyDue(null, now), true);
  assert.equal(isVerifyDue(new Date('2027-01-02T00:00:00Z'), now), false);
  assert.equal(isVerifyDue(new Date('2026-12-30T00:00:00Z'), now), true);
});

test('backupFileName: formato vuumbora-AAAAMMDDTHHMMSSZ.vbk', () => {
  const name = backupFileName(new Date('2027-01-02T03:04:05.123Z'));
  assert.equal(name, 'vuumbora-20270102T030405Z.vbk');
  assert.equal(isBackupFileName(name), true);
  assert.equal(isBackupFileName('vuumbora-qualquer.dump'), false);
  assert.equal(isBackupFileName('outra-coisa.vbk'), false);
});

test('decidePrune: nunca apaga o mais novo, mesmo se ele "deveria" estar vencido pela data', () => {
  const now = new Date('2027-02-01T00:00:00Z');
  const items = [
    { id: 'novo', createdAt: new Date('2026-01-01T00:00:00Z') }, // deliberadamente "velho" na data, mas é o keep
    { id: 'velho1', createdAt: new Date('2026-12-01T00:00:00Z') },
  ];
  const toDelete = decidePrune(items, { retentionDays: 14, keep: 'novo', now });
  assert.ok(!toDelete.includes('novo'));
  assert.deepEqual(toDelete, ['velho1']);
});

test('decidePrune: apaga só o que passou da retenção, preserva o resto', () => {
  const now = new Date('2027-02-01T00:00:00Z');
  const items = [
    { id: 'novo', createdAt: now },
    { id: 'velho', createdAt: new Date('2027-01-01T00:00:00Z') }, // 31 dias, vencido (14)
    { id: 'recente', createdAt: new Date('2027-01-30T00:00:00Z') }, // 2 dias, não vencido
  ];
  const toDelete = decidePrune(items, { retentionDays: 14, keep: 'novo', now });
  assert.deepEqual(toDelete, ['velho']);
});

test('decidePrune: se o arquivo "keep" ainda não aparece na listagem (atraso do Drive) e TODOS os listados venceram, não apaga nenhum', () => {
  const now = new Date('2027-02-01T00:00:00Z');
  // 'keep' (recém-enviado) não está em `items`: listagem pode estar atrasada. Sem essa guarda, a
  // poda apagaria TODOS os backups existentes só porque o novo ainda não apareceu na lista.
  const items = [
    { id: 'velho1', createdAt: new Date('2026-01-01T00:00:00Z') },
    { id: 'velho2', createdAt: new Date('2026-01-02T00:00:00Z') },
  ];
  const toDelete = decidePrune(items, { retentionDays: 14, keep: 'recem-enviado-ainda-nao-listado', now });
  assert.deepEqual(toDelete, []);
});

test('decidePrune: keep nulo (upload não confirmado) não apaga nada', () => {
  const items = [{ id: 'a', createdAt: new Date('2020-01-01T00:00:00Z') }];
  assert.deepEqual(decidePrune(items, { retentionDays: 14, keep: null }), []);
});

test('isStaleRunning: mais de 2h é abandonado, menos não', () => {
  const now = new Date('2027-01-01T10:00:00Z');
  assert.equal(isStaleRunning(new Date('2027-01-01T07:59:00Z'), now), true);
  assert.equal(isStaleRunning(new Date('2027-01-01T09:00:00Z'), now), false);
});

test('countTablesWithData: conta as linhas "TABLE DATA" do pg_restore --list', () => {
  const list = [';', '; Archive created at ...', '3; 2615 2200 SCHEMA - public', '181; 1259 16390 TABLE DATA public accounts', '182; 1259 16400 TABLE DATA public backup_runs'].join('\n');
  assert.equal(countTablesWithData(list), 2);
});

test('pgEnvFromUrl: extrai host/porta/banco/usuário/senha/sslmode', () => {
  const env = pgEnvFromUrl('postgres://usuario:se%23nha@host.exemplo:5555/meubanco?sslmode=require');
  assert.deepEqual(env, { PGHOST: 'host.exemplo', PGPORT: '5555', PGDATABASE: 'meubanco', PGUSER: 'usuario', PGPASSWORD: 'se#nha', PGSSLMODE: 'require' });
});

test('pgEnvFromUrl: URL inválida lança erro claro', () => {
  assert.throws(() => pgEnvFromUrl('não-é-uma-url'), /inválida/);
});

test('truncateErrorDetail: corta no limite e nunca passa de 300 por padrão', () => {
  const long = 'x'.repeat(500);
  const out = truncateErrorDetail(long);
  assert.equal(out.length, 300);
  assert.equal(truncateErrorDetail('curto'), 'curto');
});
