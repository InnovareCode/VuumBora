import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import type { BackupPort } from './backup';
import {
  BACKUP_ROLES,
  type BackupErrorCode,
  type BackupFile,
  type BackupKeyReveal,
  type BackupMissingKey,
  type BackupOverview,
  type BackupPage,
  type BackupRequest,
  type BackupRequestStatus,
  type BackupRun,
  type BackupScheduleInput,
  type GoogleCredentialsInput,
} from './backupTypes';

/**
 * Mock EXPLÍCITO do backup (nunca fallback silencioso — ver `src/api/index.ts`). Regras do contrato
 * (`docs/contrato-admin-backup.md`):
 *
 * - papel fora de `BACKUP_ROLES` → `403 forbidden` em TODA rota, lido A CADA chamada (`role()`);
 * - `run`/`google/start`/`test-connection`/`files/refresh` exigem a configuração completa (`missing`
 *   vazio) — `409 backup_incomplete`; `verify` e os demais não exigem isso por si, mas falham com o
 *   `errorCode` certo quando não há o que conferir;
 * - toda mutação que inicia trabalho devolve um `BackupRequest` `running`, que só "termina" quando
 *   alguém o CONSULTA de novo depois do tempo simulado (`settleDueRequests`) — mesma ideia de
 *   `identityCheckMock.ts#view`: o estado muda ao ser lido, não num timer de fundo;
 * - a CHAVE (`/key`) é síncrona (nunca um `BackupRequest`) e aparece por inteiro só na resposta desta
 *   chamada — o mock não a guarda em lugar nenhum depois de devolvida, igual ao servidor real.
 *
 * `needsNewKey` fica sempre `false` aqui: a causa real (o serviço de backup trocou o próprio par de
 * chaves X25519 e a chave sealed ficou ilegível) depende de uma infraestrutura que o mock não simula —
 * sinalizado para não prometer um estado que este adaptador não sabe produzir.
 *
 * `settings_untrusted` (alguém adulterou `backup_settings` fora do painel — §"Assinatura" do contrato)
 * também nunca aparece aqui pelo mesmo motivo: depende do serviço real verificando um HMAC que este
 * mock não calcula. `BACKUP_ERROR_CODES`/`BACKUP_ERROR_MESSAGE` já cobrem o texto; só não tem como este
 * adaptador produzir o cenário.
 */

const HOUR_MS = 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const NOT_FOUND: ApiError = { kind: 'not_found' };
const VALIDATION_STEP_UP: ApiError = { kind: 'validation', fields: { stepUp: 'Exigido.' } };

function succeed<T>(data: T): Result<T> {
  return { ok: true, data, origin: 'mock' };
}
function failWith<T>(error: ApiError): Result<T> {
  return { ok: false, error };
}
function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** Hash não criptográfico (FNV-1a) só para um "fingerprint" de demonstração plausível — nunca use isto fora do mock. */
function fakeFingerprint(seed: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function fakeKeyMaterial(seed: string): string {
  let text = '';
  for (let i = 0; i < 4; i += 1) text += fakeFingerprint(seed + String(i)).padStart(8, '0');
  return text; // 32 hex chars — suficiente para parecer uma chave em telas de demonstração.
}

function randomToken(): string {
  return Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
}

function currentOrigin(): string {
  return typeof window !== 'undefined' && window.location ? window.location.origin : 'https://admin.vuumbora.com.br';
}

interface MockRequestRecord {
  readonly id: string;
  readonly kind: string;
  status: BackupRequestStatus;
  errorCode: BackupErrorCode | null;
  result: Record<string, unknown> | null;
  /** Quando `settleDueRequests` deve terminar este pedido (simula o trabalho assíncrono do serviço). */
  readonly settleAtMs: number;
  readonly settle: () => void;
}

interface MockState {
  schedule: { enabled: boolean; hourLocal: number; retentionDays: number; alertAfterHours: number; includeDocuments: boolean };
  service: { online: boolean; lastSeenAtMs: number | null; documentsAvailable: boolean };
  google: { clientId: string | null; hasClientSecret: boolean; status: 'disconnected' | 'connected' | 'revoked'; email: string | null; connectedAtMs: number | null };
  key: { fingerprint: string | null; createdAtMs: number | null };
  /** `null` = nunca ligou de verdade — a rotina antiga (`legacy`) ainda cobre o dia, goste ou não do que `enabled` diz. */
  activatedAtMs: number | null;
  runs: BackupRun[];
  files: BackupFile[];
  requests: Map<string, MockRequestRecord>;
  oauthStates: Map<string, { readonly expiresAtMs: number; used: boolean }>;
}

/**
 * Cenário inicial só para fotografar estados difíceis de alcançar clicando (atrasado, nunca rodou,
 * rotina antiga, serviço fora do ar). NUNCA existe no adaptador http — lido uma vez, só em modo mock, de
 * `?backupDemo=`. Sem o parâmetro, nasce vazio (o estado real do primeiro acesso).
 */
export type BackupDemoScenario = 'empty' | 'configured' | 'late' | 'never_ran' | 'legacy' | 'service_down';

function readDemoScenario(): BackupDemoScenario {
  if (typeof window === 'undefined' || !window.location) return 'empty';
  const value = new URLSearchParams(window.location.search).get('backupDemo');
  return value === 'configured' || value === 'late' || value === 'never_ran' || value === 'legacy' || value === 'service_down' ? value : 'empty';
}

function buildInitialState(nowMs: number, scenario: BackupDemoScenario): MockState {
  const base: MockState = {
    schedule: { enabled: false, hourLocal: 3, retentionDays: 14, alertAfterHours: 36, includeDocuments: true },
    service: { online: true, lastSeenAtMs: nowMs, documentsAvailable: true },
    google: { clientId: null, hasClientSecret: false, status: 'disconnected', email: null, connectedAtMs: null },
    key: { fingerprint: null, createdAtMs: null },
    activatedAtMs: null,
    runs: [],
    files: [],
    requests: new Map(),
    oauthStates: new Map(),
  };

  if (scenario === 'service_down') {
    base.service.online = false;
    base.service.lastSeenAtMs = nowMs - 45 * MIN_MS;
    return base;
  }
  if (scenario === 'legacy') {
    // Faltando a chave: a rotina antiga continua cobrindo o dia, mesmo com Google já conectado.
    base.google = { clientId: '123.apps.googleusercontent.com', hasClientSecret: true, status: 'connected', email: 'dono@vuumbora.com.br', connectedAtMs: nowMs - 5 * 24 * HOUR_MS };
    return base;
  }
  if (scenario === 'never_ran' || scenario === 'late' || scenario === 'configured') {
    base.google = { clientId: '123.apps.googleusercontent.com', hasClientSecret: true, status: 'connected', email: 'dono@vuumbora.com.br', connectedAtMs: nowMs - 10 * 24 * HOUR_MS };
    base.key = { fingerprint: fakeFingerprint('demo-key'), createdAtMs: nowMs - 10 * 24 * HOUR_MS };
    base.schedule.enabled = true;
    base.activatedAtMs = nowMs - 10 * 24 * HOUR_MS;
  }
  if (scenario === 'late') {
    const finishedAtMs = nowMs - (base.schedule.alertAfterHours + 6) * HOUR_MS;
    const run: BackupRun = {
      id: 'run-late-1',
      kind: 'copy',
      trigger: 'scheduled',
      status: 'success',
      startedAt: iso(finishedAtMs - 2 * MIN_MS),
      finishedAt: iso(finishedAtMs),
      sizeBytes: 18_874_368,
      tablesCount: 42,
      documentsCount: 310,
      fileName: `vuumbora-${iso(finishedAtMs).replace(/[-:]/g, '').slice(0, 15)}Z.vbk`,
      keyFingerprint: base.key.fingerprint,
      errorCode: null,
      errorDetail: null,
    };
    base.runs = [run];
    base.files = [{ id: 'file-late-1', name: run.fileName ?? 'vuumbora.vbk', createdAt: run.finishedAt ?? iso(finishedAtMs), sizeBytes: run.sizeBytes, keyFingerprint: base.key.fingerprint, opensWithCurrentKey: true, driveUrl: 'https://drive.google.com/drive/folders/demo' }];
  }
  if (scenario === 'configured') {
    const finishedAtMs = nowMs - 5 * HOUR_MS;
    const run: BackupRun = {
      id: 'run-ok-1',
      kind: 'copy',
      trigger: 'scheduled',
      status: 'success',
      startedAt: iso(finishedAtMs - 90_000),
      finishedAt: iso(finishedAtMs),
      sizeBytes: 21_004_288,
      tablesCount: 44,
      documentsCount: 318,
      fileName: `vuumbora-${iso(finishedAtMs).replace(/[-:]/g, '').slice(0, 15)}Z.vbk`,
      keyFingerprint: base.key.fingerprint,
      errorCode: null,
      errorDetail: null,
    };
    const verify: BackupRun = { ...run, id: 'verify-ok-1', kind: 'verify', trigger: 'scheduled' };
    base.runs = [verify, run];
    base.files = [{ id: 'file-ok-1', name: run.fileName ?? 'vuumbora.vbk', createdAt: run.finishedAt ?? iso(finishedAtMs), sizeBytes: run.sizeBytes, keyFingerprint: base.key.fingerprint, opensWithCurrentKey: true, driveUrl: 'https://drive.google.com/drive/folders/demo' }];
  }
  return base;
}

export interface MockBackupOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
  /** Atraso simulado de cada requisição assíncrona até `BackupRequest` virar `done`/`failed` (padrão 2.200 ms — pouco mais de um ciclo de consulta de 2 s). */
  readonly settleMs?: number;
}

export function createMockBackupAdapter(options: MockBackupOptions): BackupPort {
  const now = options.now ?? (() => Date.now());
  const settleMs = options.settleMs ?? 2200;
  const state = buildInitialState(now(), readDemoScenario());
  let requestSeq = 0;
  let keySeq = 0;

  function isOwner(): boolean {
    const role = options.role();
    return !!role && BACKUP_ROLES.includes(role);
  }

  function computeMissing(): BackupMissingKey[] {
    const missing: BackupMissingKey[] = [];
    if (!state.service.online) missing.push('service');
    if (state.google.clientId == null || !state.google.hasClientSecret) missing.push('google_credentials');
    if (state.google.status !== 'connected') missing.push('google_connection');
    if (state.key.fingerprint == null) missing.push('key');
    return missing;
  }

  /** Avança qualquer pedido cujo tempo simulado já passou — chamado no início de toda leitura (overview, lista, detalhe do pedido). */
  function settleDueRequests(): void {
    const nowMs = now();
    for (const record of state.requests.values()) {
      if (record.status === 'running' && nowMs >= record.settleAtMs) record.settle();
    }
  }

  function openRequests(): BackupRequest[] {
    return [...state.requests.values()]
      .filter((r) => r.status === 'queued' || r.status === 'running')
      .map((r) => ({ id: r.id, kind: r.kind, status: r.status, errorCode: r.errorCode, result: r.result }));
  }

  function overviewSnapshot(): BackupOverview {
    const missing = computeMissing();
    const legacyActive = state.activatedAtMs === null;
    const lastSuccess = [...state.runs].filter((r) => r.kind === 'copy' && r.status === 'success').sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!))[0] ?? null;
    const lastVerify = [...state.runs].filter((r) => r.kind === 'verify').sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!))[0] ?? null;

    let health: BackupOverview['health'];
    if (!state.service.online) health = 'service_down';
    else if (!state.schedule.enabled) health = 'off';
    else if (!lastSuccess) health = 'never';
    else if (now() - Date.parse(lastSuccess.finishedAt ?? lastSuccess.startedAt) > state.schedule.alertAfterHours * HOUR_MS) health = 'late';
    else health = 'ok';

    const nextRunAt = state.schedule.enabled ? iso(computeNextRunMs()) : null;

    return {
      health,
      service: { online: state.service.online, lastSeenAt: state.service.lastSeenAtMs != null ? iso(state.service.lastSeenAtMs) : null, documentsAvailable: state.service.documentsAvailable, legacyActive },
      schedule: { ...state.schedule, nextRunAt },
      google: {
        clientId: state.google.clientId,
        hasClientSecret: state.google.hasClientSecret,
        redirectUri: `${currentOrigin()}/settings/backup`,
        status: state.google.status,
        email: state.google.email,
        connectedAt: state.google.connectedAtMs != null ? iso(state.google.connectedAtMs) : null,
      },
      key: { fingerprint: state.key.fingerprint, createdAt: state.key.createdAtMs != null ? iso(state.key.createdAtMs) : null, needsNewKey: false },
      lastSuccess,
      lastVerify,
      openRequests: openRequests(),
      missing,
    };
  }

  function computeNextRunMs(): number {
    const nowMs = now();
    const date = new Date(nowMs);
    // Horário de Brasília (UTC-3, sem horário de verão).
    date.setUTCHours(state.schedule.hourLocal + 3, 0, 0, 0);
    if (date.getTime() <= nowMs) date.setUTCDate(date.getUTCDate() + 1);
    return date.getTime();
  }

  function addRequest(kind: string, onSettle: (record: MockRequestRecord) => void): BackupRequest {
    requestSeq += 1;
    const id = `req-${requestSeq}`;
    const record: MockRequestRecord = {
      id,
      kind,
      status: 'running',
      errorCode: null,
      result: null,
      settleAtMs: now() + settleMs,
      settle: () => onSettle(record),
    };
    state.requests.set(id, record);
    return { id: record.id, kind: record.kind, status: record.status, errorCode: record.errorCode, result: record.result };
  }

  function finishRequest(record: MockRequestRecord, outcome: { readonly errorCode?: BackupErrorCode; readonly result?: Record<string, unknown> }): void {
    record.status = outcome.errorCode ? 'failed' : 'done';
    record.errorCode = outcome.errorCode ?? null;
    record.result = outcome.result ?? null;
  }

  return {
    async getOverview() {
      if (!isOwner()) return failWith(FORBIDDEN);
      settleDueRequests();
      return succeed(overviewSnapshot());
    },

    async listRuns(page) {
      if (!isOwner()) return failWith(FORBIDDEN);
      settleDueRequests();
      const pageSize = 10;
      const sorted = [...state.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      const start = Math.max(0, (page - 1) * pageSize);
      return succeed<BackupPage<BackupRun>>({ items: sorted.slice(start, start + pageSize), page, pageSize, total: sorted.length });
    },

    async listFiles(page) {
      if (!isOwner()) return failWith(FORBIDDEN);
      settleDueRequests();
      const pageSize = 10;
      const sorted = [...state.files].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const start = Math.max(0, (page - 1) * pageSize);
      return succeed<BackupPage<BackupFile>>({ items: sorted.slice(start, start + pageSize), page, pageSize, total: sorted.length });
    },

    async getRequest(id) {
      if (!isOwner()) return failWith(FORBIDDEN);
      settleDueRequests();
      const record = state.requests.get(id);
      if (!record) return failWith(NOT_FOUND);
      return succeed<BackupRequest>({ id: record.id, kind: record.kind, status: record.status, errorCode: record.errorCode, result: record.result });
    },

    async saveSchedule(input, stepUp) {
      if (!isOwner()) return failWith(FORBIDDEN);
      if (!stepUp) return failWith(VALIDATION_STEP_UP);
      if (input.enabled) {
        const missing = computeMissing();
        if (missing.length > 0) return failWith({ kind: 'backup_incomplete', missing });
      }
      state.schedule = { enabled: input.enabled, hourLocal: input.hourLocal, retentionDays: input.retentionDays, alertAfterHours: input.alertAfterHours, includeDocuments: input.includeDocuments };
      if (input.enabled && state.activatedAtMs === null) state.activatedAtMs = now();
      return succeed(overviewSnapshot());
    },

    async saveGoogleCredentials(input, stepUp) {
      if (!isOwner()) return failWith(FORBIDDEN);
      if (!stepUp) return failWith(VALIDATION_STEP_UP);
      state.google = { ...state.google, clientId: input.clientId, hasClientSecret: input.clientSecret !== undefined ? true : state.google.hasClientSecret };
      return succeed(overviewSnapshot());
    },

    async startGoogleAuth(stepUp) {
      if (!isOwner()) return failWith(FORBIDDEN);
      if (!stepUp) return failWith(VALIDATION_STEP_UP);
      if (state.google.clientId == null || !state.google.hasClientSecret) return failWith({ kind: 'backup_incomplete', missing: ['google_credentials'] });
      const token = randomToken();
      state.oauthStates.set(token, { expiresAtMs: now() + 10 * MIN_MS, used: false });
      const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(state.google.clientId)}&redirect_uri=${encodeURIComponent(`${currentOrigin()}/settings/backup`)}&response_type=code&access_type=offline&prompt=consent&scope=${encodeURIComponent('https://www.googleapis.com/auth/drive.file')}&state=${token}`;
      return succeed({ url });
    },

    async finishGoogleAuth(code, state_) {
      if (!isOwner()) return failWith(FORBIDDEN);
      const entry = state.oauthStates.get(state_);
      if (!entry || entry.used || now() > entry.expiresAtMs) return failWith({ kind: 'google_state_invalid' });
      entry.used = true;
      if (!code) return failWith({ kind: 'google_state_invalid' });
      return succeed(
        addRequest('connect', (record) => {
          state.google = { ...state.google, status: 'connected', email: 'dono@vuumbora.com.br', connectedAtMs: now() };
          finishRequest(record, { result: { email: state.google.email } });
        }),
      );
    },

    async disconnectGoogle(stepUp) {
      if (!isOwner()) return failWith(FORBIDDEN);
      if (!stepUp) return failWith(VALIDATION_STEP_UP);
      return succeed(
        addRequest('disconnect', (record) => {
          state.google = { clientId: state.google.clientId, hasClientSecret: state.google.hasClientSecret, status: 'disconnected', email: null, connectedAtMs: null };
          state.schedule = { ...state.schedule, enabled: false };
          finishRequest(record, { result: {} });
        }),
      );
    },

    async generateOrReplaceKey(replace, stepUp) {
      if (!isOwner()) return failWith(FORBIDDEN);
      if (!stepUp) return failWith(VALIDATION_STEP_UP);
      if (state.key.fingerprint != null && !replace) return failWith({ kind: 'backup_key_exists' });
      keySeq += 1;
      const nowMs = now();
      // `keySeq` (não só `nowMs`): dois pedidos no mesmo milissegundo (comum em teste) não podem gerar a MESMA chave.
      const key = fakeKeyMaterial(`${nowMs}-${keySeq}`);
      const fingerprint = fakeFingerprint(key);
      if (replace) state.files = state.files.map((file) => ({ ...file, opensWithCurrentKey: false }));
      state.key = { fingerprint, createdAtMs: nowMs };
      const fileName = `vuumbora-backup-key-${iso(nowMs).slice(0, 10)}.txt`;
      const fileText = [
        'VuumBora — chave do backup',
        `Gerada em ${iso(nowMs)}`,
        `Impressão digital: ${fingerprint}`,
        '',
        'Guarde este arquivo fora do servidor. Sem esta chave as cópias de segurança não abrem.',
        '',
        key,
        '',
      ].join('\n');
      return succeed<BackupKeyReveal>({ key, fingerprint, createdAt: iso(nowMs), fileName, fileText });
    },

    async runBackup() {
      if (!isOwner()) return failWith(FORBIDDEN);
      const missing = computeMissing();
      if (missing.length > 0) return failWith({ kind: 'backup_incomplete', missing });
      if ([...state.requests.values()].some((r) => r.kind === 'run' && (r.status === 'queued' || r.status === 'running'))) return failWith({ kind: 'backup_busy' });
      return succeed(
        addRequest('run', (record) => {
          const nowMs = now();
          if (state.schedule.includeDocuments && !state.service.documentsAvailable) {
            const run: BackupRun = {
              id: `run-${record.id}`,
              kind: 'copy',
              trigger: 'manual',
              status: 'failed',
              startedAt: iso(nowMs - 1500),
              finishedAt: iso(nowMs),
              sizeBytes: null,
              tablesCount: null,
              documentsCount: null,
              fileName: null,
              keyFingerprint: state.key.fingerprint,
              errorCode: 'documents_failed',
              errorDetail: 'A pasta de documentos não está acessível ao serviço.',
            };
            state.runs = [run, ...state.runs];
            finishRequest(record, { errorCode: 'documents_failed', result: { runId: run.id } });
            return;
          }
          const fileName = `vuumbora-${iso(nowMs).replace(/[-:]/g, '').slice(0, 15)}Z.vbk`;
          const run: BackupRun = {
            id: `run-${record.id}`,
            kind: 'copy',
            trigger: 'manual',
            status: 'success',
            startedAt: iso(nowMs - 2500),
            finishedAt: iso(nowMs),
            sizeBytes: 19_000_000 + Math.round(Math.random() * 4_000_000),
            tablesCount: 44,
            documentsCount: state.schedule.includeDocuments ? 320 : null,
            fileName,
            keyFingerprint: state.key.fingerprint,
            errorCode: null,
            errorDetail: null,
          };
          state.runs = [run, ...state.runs];
          state.files = [{ id: `file-${record.id}`, name: fileName, createdAt: run.finishedAt!, sizeBytes: run.sizeBytes, keyFingerprint: state.key.fingerprint, opensWithCurrentKey: true, driveUrl: 'https://drive.google.com/drive/folders/demo' }, ...state.files];
          state.service.lastSeenAtMs = nowMs;
          finishRequest(record, { result: { runId: run.id, fileName } });
        }),
      );
    },

    async verifyBackup(fileId) {
      if (!isOwner()) return failWith(FORBIDDEN);
      if ([...state.requests.values()].some((r) => r.kind === 'verify' && (r.status === 'queued' || r.status === 'running'))) return failWith({ kind: 'backup_busy' });
      const target = fileId ? state.files.find((f) => f.id === fileId) : [...state.files].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return succeed(
        addRequest('verify', (record) => {
          const nowMs = now();
          if (!target) {
            const run: BackupRun = {
              id: `verify-${record.id}`,
              kind: 'verify',
              trigger: 'manual',
              status: 'failed',
              startedAt: iso(nowMs - 800),
              finishedAt: iso(nowMs),
              sizeBytes: null,
              tablesCount: null,
              documentsCount: null,
              fileName: null,
              keyFingerprint: state.key.fingerprint,
              errorCode: 'no_backup',
              errorDetail: 'Nenhuma cópia encontrada no destino.',
            };
            state.runs = [run, ...state.runs];
            finishRequest(record, { errorCode: 'no_backup', result: { runId: run.id } });
            return;
          }
          if (state.key.fingerprint == null) {
            finishRequest(record, { errorCode: 'key_missing', result: {} });
            return;
          }
          const mismatch = !target.opensWithCurrentKey;
          const run: BackupRun = {
            id: `verify-${record.id}`,
            kind: 'verify',
            trigger: 'manual',
            status: mismatch ? 'failed' : 'success',
            startedAt: iso(nowMs - 1800),
            finishedAt: iso(nowMs),
            sizeBytes: target.sizeBytes,
            tablesCount: mismatch ? null : 44,
            documentsCount: mismatch ? null : 320,
            fileName: target.name,
            keyFingerprint: target.keyFingerprint,
            errorCode: mismatch ? 'key_mismatch' : null,
            errorDetail: mismatch ? 'A chave salva hoje não abre este arquivo.' : null,
          };
          state.runs = [run, ...state.runs];
          finishRequest(record, mismatch ? { errorCode: 'key_mismatch', result: { runId: run.id } } : { result: { runId: run.id, tables: 44 } });
        }),
      );
    },

    async testConnection() {
      if (!isOwner()) return failWith(FORBIDDEN);
      if (state.google.status !== 'connected') return failWith({ kind: 'backup_incomplete', missing: ['google_connection'] });
      return succeed(
        addRequest('test_connection', (record) => {
          finishRequest(record, { result: { email: state.google.email } });
        }),
      );
    },

    async refreshFiles() {
      if (!isOwner()) return failWith(FORBIDDEN);
      if (state.google.status !== 'connected') return failWith({ kind: 'backup_incomplete', missing: ['google_connection'] });
      return succeed(
        addRequest('refresh_files', (record) => {
          finishRequest(record, { result: { count: state.files.length } });
        }),
      );
    },
  };
}
