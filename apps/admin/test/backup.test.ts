/**
 * Backup (docs/contrato-admin-backup.md): o mock do painel (`createMockBackupAdapter`) e o adaptador
 * http contra um `fetch` falso — cobre papel (só `dono`), `missing`/`backup_incomplete`, a chave (gerar,
 * já existir, trocar), o fluxo do Google (credenciais, começar, voltar, desconectar) e o pedido
 * assíncrono terminando só quando CONSULTADO de novo depois do tempo simulado.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createHttpBackupAdapter } from '../src/api/backup';
import { createMockBackupAdapter } from '../src/api/backupMock';
import type { AdminRole } from '../src/api/types';
import type { BackupRequest } from '../src/api/backupTypes';

const NOW = Date.parse('2027-01-02T12:00:00Z');
const STEP_UP = { password: 'qualquer-coisa', code: '123456' };

function mock(initialRole: AdminRole | null = 'dono', settleMs = 2000) {
  let role = initialRole;
  let current = NOW;
  const port = createMockBackupAdapter({ role: () => role, now: () => current, settleMs });
  return {
    port,
    setRole: (next: AdminRole | null) => (role = next),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

async function settle(port: ReturnType<typeof mock>['port'], advance: (ms: number) => void, request: BackupRequest, ms: number): Promise<BackupRequest> {
  advance(ms);
  return ok(await port.getRequest(request.id));
}

describe('papel: só dono', () => {
  for (const role of ['suporte', 'financeiro', 'revisor_documentos', 'operacao', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 em toda rota`, async () => {
      const { port } = mock(role);
      assert.deepEqual(await port.getOverview(), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.runBackup(), { ok: false, error: { kind: 'forbidden' } });
      assert.deepEqual(await port.saveSchedule({ enabled: false, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true }, STEP_UP), {
        ok: false,
        error: { kind: 'forbidden' },
      });
    });
  }
});

describe('getOverview: estado inicial', () => {
  test('nada configurado: automático desligado, tudo em "missing", exceto o serviço', async () => {
    const { port } = mock();
    const data = ok(await port.getOverview());
    assert.equal(data.health, 'off');
    assert.deepEqual([...data.missing].sort(), ['google_connection', 'google_credentials', 'key']);
    assert.equal(data.schedule.enabled, false);
    assert.equal(data.google.status, 'disconnected');
    assert.equal(data.key.fingerprint, null);
    assert.equal(data.lastSuccess, null);
  });
});

describe('saveSchedule: ligar exige configuração completa', () => {
  test('enabled:true com algo faltando → 409 backup_incomplete, nomeia o que falta', async () => {
    const { port } = mock();
    const result = await port.saveSchedule({ enabled: true, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true }, STEP_UP);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.kind, 'backup_incomplete');
      if (result.error.kind === 'backup_incomplete') assert.ok(result.error.missing.includes('key'));
    }
  });

  test('enabled:false sempre aceito, mesmo sem nada configurado', async () => {
    const { port } = mock();
    const data = ok(await port.saveSchedule({ enabled: false, hourLocal: 4, retentionDays: 20, alertAfterHours: 48, includeDocuments: false }, STEP_UP));
    assert.equal(data.schedule.hourLocal, 4);
    assert.equal(data.schedule.includeDocuments, false);
  });

  test('sem stepUp: recusado', async () => {
    const { port } = mock();
    // @ts-expect-error — propositalmente sem stepUp.
    const result = await port.saveSchedule({ enabled: false, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true });
    assert.equal(result.ok, false);
  });
});

describe('chave do backup', () => {
  test('gerar: aparece por inteiro uma vez, com impressão digital', async () => {
    const { port } = mock();
    const reveal = ok(await port.generateOrReplaceKey(false, STEP_UP));
    assert.equal(reveal.key.length > 0, true);
    assert.equal(reveal.fingerprint.length > 0, true);
    assert.ok(reveal.fileText.includes(reveal.key));

    const overview = ok(await port.getOverview());
    assert.equal(overview.key.fingerprint, reveal.fingerprint);
    assert.ok(!overview.missing.includes('key'));
  });

  test('gerar de novo sem "replace": 409 backup_key_exists', async () => {
    const { port } = mock();
    ok(await port.generateOrReplaceKey(false, STEP_UP));
    const result = await port.generateOrReplaceKey(false, STEP_UP);
    assert.deepEqual(result, { ok: false, error: { kind: 'backup_key_exists' } });
  });

  test('trocar com "replace:true": gera outra chave, diferente da anterior', async () => {
    const { port } = mock();
    const first = ok(await port.generateOrReplaceKey(false, STEP_UP));
    const second = ok(await port.generateOrReplaceKey(true, STEP_UP));
    assert.notEqual(second.fingerprint, first.fingerprint);
  });
});

describe('Google: credenciais, começar, voltar, desconectar', () => {
  test('começar sem credenciais salvas: 409 backup_incomplete', async () => {
    const { port } = mock();
    const result = await port.startGoogleAuth(STEP_UP);
    assert.equal(result.ok, false);
    if (!result.ok && result.error.kind === 'backup_incomplete') assert.deepEqual(result.error.missing, ['google_credentials']);
  });

  test('salvar credenciais, começar, voltar com state errado: google_state_invalid', async () => {
    const { port } = mock();
    ok(await port.saveGoogleCredentials({ clientId: 'abc.apps.googleusercontent.com', clientSecret: 'segredo' }, STEP_UP));
    const { url } = ok(await port.startGoogleAuth(STEP_UP));
    assert.ok(url.includes('state='));
    const result = await port.finishGoogleAuth('codigo-qualquer', 'state-errado');
    assert.deepEqual(result, { ok: false, error: { kind: 'google_state_invalid' } });
  });

  test('voltar com o state certo: pedido fica running, e só vira connected depois de consultado de novo', async () => {
    const { port, advance } = mock();
    ok(await port.saveGoogleCredentials({ clientId: 'abc.apps.googleusercontent.com', clientSecret: 'segredo' }, STEP_UP));
    const { url } = ok(await port.startGoogleAuth(STEP_UP));
    const state = new URL(url).searchParams.get('state')!;
    const request = ok(await port.finishGoogleAuth('codigo-qualquer', state));
    assert.equal(request.status, 'running');

    const overviewBefore = ok(await port.getOverview());
    assert.equal(overviewBefore.google.status, 'disconnected'); // ainda não terminou.

    const done = await settle(port, advance, request, 2500);
    assert.equal(done.status, 'done');
    const overviewAfter = ok(await port.getOverview());
    assert.equal(overviewAfter.google.status, 'connected');
    assert.equal(overviewAfter.google.email, 'dono@vuumbora.com.br');
  });

  test('mesmo state usado duas vezes: a segunda é google_state_invalid', async () => {
    const { port } = mock();
    ok(await port.saveGoogleCredentials({ clientId: 'abc.apps.googleusercontent.com', clientSecret: 'segredo' }, STEP_UP));
    const { url } = ok(await port.startGoogleAuth(STEP_UP));
    const state = new URL(url).searchParams.get('state')!;
    ok(await port.finishGoogleAuth('codigo-qualquer', state));
    const second = await port.finishGoogleAuth('codigo-qualquer', state);
    assert.deepEqual(second, { ok: false, error: { kind: 'google_state_invalid' } });
  });

  test('desconectar: pedido termina com a conta desconectada e o automático desligado', async () => {
    const { port, advance } = mock();
    ok(await port.saveGoogleCredentials({ clientId: 'abc.apps.googleusercontent.com', clientSecret: 'segredo' }, STEP_UP));
    const { url } = ok(await port.startGoogleAuth(STEP_UP));
    const state = new URL(url).searchParams.get('state')!;
    const connectRequest = ok(await port.finishGoogleAuth('codigo', state));
    await settle(port, advance, connectRequest, 2500);
    ok(await port.generateOrReplaceKey(false, STEP_UP));
    ok(await port.saveSchedule({ enabled: true, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true }, STEP_UP));

    const disconnectRequest = ok(await port.disconnectGoogle(STEP_UP));
    await settle(port, advance, disconnectRequest, 2500);
    const overview = ok(await port.getOverview());
    assert.equal(overview.google.status, 'disconnected');
    assert.equal(overview.schedule.enabled, false);
  });
});

describe('runBackup/verifyBackup: incompleto, ocupado e resultado', () => {
  test('runBackup com algo faltando: 409 backup_incomplete, nunca cria pedido', async () => {
    const { port } = mock();
    const result = await port.runBackup();
    assert.equal(result.ok, false);
    const overview = ok(await port.getOverview());
    assert.equal(overview.openRequests.length, 0);
  });

  test('backup completo: run cria um histórico de sucesso e aparece em listRuns/listFiles', async () => {
    const { port, advance } = mock();
    ok(await port.saveGoogleCredentials({ clientId: 'abc.apps.googleusercontent.com', clientSecret: 'segredo' }, STEP_UP));
    const { url } = ok(await port.startGoogleAuth(STEP_UP));
    const state = new URL(url).searchParams.get('state')!;
    const connectRequest = ok(await port.finishGoogleAuth('codigo', state));
    await settle(port, advance, connectRequest, 2500);
    ok(await port.generateOrReplaceKey(false, STEP_UP));

    const runRequest = ok(await port.runBackup());
    assert.equal(runRequest.status, 'running');
    const secondAttempt = await port.runBackup();
    assert.deepEqual(secondAttempt, { ok: false, error: { kind: 'backup_busy' } });

    const done = await settle(port, advance, runRequest, 3000);
    assert.equal(done.status, 'done');

    const runs = ok(await port.listRuns(1));
    assert.equal(runs.items.length, 1);
    assert.equal(runs.items[0]!.status, 'success');
    const files = ok(await port.listFiles(1));
    assert.equal(files.items.length, 1);

    const overview = ok(await port.getOverview());
    assert.equal(overview.health, 'off'); // schedule continua desligado — rodar manual não liga o automático.
    assert.ok(overview.lastSuccess);
  });

  test('verifyBackup sem nenhuma cópia: termina com errorCode no_backup', async () => {
    const { port, advance } = mock();
    const request = ok(await port.verifyBackup());
    const done = await settle(port, advance, request, 2500);
    assert.equal(done.status, 'failed');
    assert.equal(done.errorCode, 'no_backup');
  });
});

describe('testConnection/refreshFiles: exigem Google conectado', () => {
  test('sem conexão: 409 backup_incomplete com google_connection', async () => {
    const { port } = mock();
    const result = await port.testConnection();
    assert.equal(result.ok, false);
    if (!result.ok && result.error.kind === 'backup_incomplete') assert.deepEqual(result.error.missing, ['google_connection']);
    const resultFiles = await port.refreshFiles();
    assert.equal(resultFiles.ok, false);
  });
});

// =======================================================================================================
// Adaptador http contra um `fetch` falso — prova a tradução de status/código em `client.ts`.
// =======================================================================================================

const BASE = 'https://api.exemplo.invalid';

let reply: () => { readonly status: number; readonly body: unknown } = () => ({ status: 200, body: { ok: true, data: {} } });
const realFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = (async () => {
    const { status, body } = reply();
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('http: traduções específicas desta área', () => {
  test('POST / → 409 backup_incomplete: nomeia o que falta', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'backup_incomplete', message: 'falta configurar', missing: ['key', 'google_connection'] } } });
    const port = createHttpBackupAdapter(BASE);
    const result = await port.saveSchedule({ enabled: true, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true }, STEP_UP);
    assert.deepEqual(result, { ok: false, error: { kind: 'backup_incomplete', missing: ['key', 'google_connection'] } });
  });

  test('POST /run → 409 backup_busy', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'backup_busy', message: 'já rodando' } } });
    const port = createHttpBackupAdapter(BASE);
    const result = await port.runBackup();
    assert.deepEqual(result, { ok: false, error: { kind: 'backup_busy' } });
  });

  test('POST /key → 409 backup_key_exists', async () => {
    reply = () => ({ status: 409, body: { ok: false, error: { code: 'backup_key_exists', message: 'já existe' } } });
    const port = createHttpBackupAdapter(BASE);
    const result = await port.generateOrReplaceKey(false, STEP_UP);
    assert.deepEqual(result, { ok: false, error: { kind: 'backup_key_exists' } });
  });

  test('qualquer rota → 503 backup_service_offline', async () => {
    reply = () => ({ status: 503, body: { ok: false, error: { code: 'backup_service_offline', message: 'sem sinal' } } });
    const port = createHttpBackupAdapter(BASE);
    const result = await port.getOverview();
    assert.deepEqual(result, { ok: false, error: { kind: 'backup_service_offline' } });
  });

  test('POST /google/finish → 400 google_state_invalid', async () => {
    reply = () => ({ status: 400, body: { ok: false, error: { code: 'google_state_invalid', message: 'vencido' } } });
    const port = createHttpBackupAdapter(BASE);
    const result = await port.finishGoogleAuth('codigo', 'state');
    assert.deepEqual(result, { ok: false, error: { kind: 'google_state_invalid' } });
  });

  test('GET /runs?page= — lista paginada', async () => {
    reply = () => ({
      status: 200,
      body: {
        ok: true,
        data: {
          items: [
            {
              id: 'r1',
              kind: 'copy',
              trigger: 'manual',
              status: 'success',
              startedAt: '2027-01-01T03:00:00Z',
              finishedAt: '2027-01-01T03:02:00Z',
              sizeBytes: 1024,
              tablesCount: 10,
              documentsCount: 5,
              fileName: 'vuumbora-teste.vbk',
              keyFingerprint: 'abc123',
              errorCode: null,
              errorDetail: null,
            },
          ],
          page: 1,
          pageSize: 10,
          total: 1,
        },
      },
    });
    const port = createHttpBackupAdapter(BASE);
    const result = await port.listRuns(1);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.data.total, 1);
      assert.equal(result.data.items[0]!.id, 'r1');
    }
  });

  test('GET / com "health" desconhecido: contract_mismatch (falha fechada)', async () => {
    reply = () => ({ status: 200, body: { ok: true, data: { health: 'nao_existe' } } });
    const port = createHttpBackupAdapter(BASE);
    const result = await port.getOverview();
    assert.deepEqual(result, { ok: false, error: { kind: 'contract_mismatch' } });
  });
});
