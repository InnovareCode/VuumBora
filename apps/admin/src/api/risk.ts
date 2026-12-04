import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import {
  RESOLUTION_NOTE_MAX_LENGTH,
  RESOLUTION_NOTE_MIN_LENGTH,
  RISK_CASE_RESOLUTIONS,
  RISK_CASE_ROLES,
  RISK_RULE_CODES,
  RISK_RULE_ROLES,
  resolutionAppliesTo,
  type ResolveRiskCaseInput,
  type ResolveRiskCaseResult,
  type RiskCaseDetail,
  type RiskCaseHold,
  type RiskCaseQueueInput,
  type RiskCaseQueueItem,
  type RiskCaseQueueResult,
  type RiskCaseSignal,
  type RiskCaseSubject,
  type RiskRule,
  type RiskRuleAction,
  type RiskRuleCode,
  type RiskRulePatchInput,
} from './riskTypes';
import { parseRiskCaseDetail, parseRiskCaseQueueResponse, parseResolveRiskCaseResult, parseRiskRule, parseRiskRuleList, type Parsed } from './riskResponses';

/**
 * Casos do antifraude (fase A2, `docs/arquitetura-antifraude-e-fila-lgpd.md` §A2/§A6) — leitura e
 * decisão, papéis `dono` e `operacao`. Rota real: `GET /v1/admin/risk/cases`,
 * `GET /v1/admin/risk/cases/:id`, `POST /v1/admin/risk/cases/:id/resolve`. `resolve` é decisão de CASO
 * (não de configuração) — SEM step-up, mas COM `Idempotency-Key` obrigatório.
 *
 * `rules`/`updateRule` (fase A3, §A6) entraram no MESMO port: regra do antifraude, só `dono`
 * (`RISK_RULE_ROLES`, diferente de `RISK_CASE_ROLES`). Rota real: `GET /v1/admin/risk/rules`,
 * `POST /v1/admin/risk/rules/:code`. `stepUp` é CONDICIONAL — só quando a mudança liga uma regra
 * `hold`; a tela tenta sem `stepUp` e reage ao `409 step_up_required` (nunca prediz).
 */
export interface RiskPort {
  /** `400 invalid_query` · `400 invalid_cursor`. */
  cases(input?: RiskCaseQueueInput): Promise<Result<RiskCaseQueueResult>>;
  /** `404 not_found`. Cada chamada é uma visualização auditada (`risk_case.viewed`). */
  caseDetail(caseId: string): Promise<Result<RiskCaseDetail>>;
  /**
   * `400 validation_failed` · `403 own_registration` · `403 driver_suspend_role_required` ·
   * `409 case_already_resolved` · `409 case_conflict` · `409 resolution_not_applicable`.
   */
  resolveCase(caseId: string, input: ResolveRiskCaseInput, idempotencyKey: string): Promise<Result<ResolveRiskCaseResult>>;
  /** `GET /v1/admin/risk/rules` — o catálogo FECHADO inteiro (14 linhas). Só `dono`. */
  rules(): Promise<Result<readonly RiskRule[]>>;
  /**
   * `POST /v1/admin/risk/rules/:code`. `409 config_conflict` · `409 step_up_required` (peça o 2FA e
   * reenvie o MESMO corpo com `stepUp`) · `409 enabled_requires_config` · `409 hold_requires_duration`.
   */
  updateRule(code: RiskRuleCode, patch: RiskRulePatchInput): Promise<Result<RiskRule>>;
}

const FIELD_BY_CODE: Readonly<Record<string, string>> = {
  invalid_cursor: 'cursor',
  validation_failed: 'note',
};

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta dos casos do antifraude incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpRiskAdapter(baseUrl: string): RiskPort {
  const request = createHttpRequester(baseUrl);
  return {
    async cases(input = {}) {
      const params = new URLSearchParams();
      if (input.status !== undefined) params.set('status', input.status);
      if (input.priority !== undefined) params.set('priority', input.priority);
      if (input.subjectKind !== undefined) params.set('subjectKind', input.subjectKind);
      if (input.cursor !== undefined) params.set('cursor', input.cursor);
      if (input.limit !== undefined) params.set('limit', String(input.limit));
      const query = params.toString();
      const result = await request<unknown>({ path: `/v1/admin/risk/cases${query ? `?${query}` : ''}`, fieldByCode: FIELD_BY_CODE });
      return finish(result, parseRiskCaseQueueResponse);
    },
    async caseDetail(caseId) {
      const result = await request<unknown>({ path: `/v1/admin/risk/cases/${encodeURIComponent(caseId)}`, fieldByCode: FIELD_BY_CODE });
      return finish(result, parseRiskCaseDetail);
    },
    async resolveCase(caseId, input, idempotencyKey) {
      const result = await request<unknown>({
        path: `/v1/admin/risk/cases/${encodeURIComponent(caseId)}/resolve`,
        method: 'POST',
        body: { resolution: input.resolution, note: input.note, expectedVersion: input.expectedVersion },
        idempotencyKey,
        fieldByCode: FIELD_BY_CODE,
      });
      return finish(result, parseResolveRiskCaseResult);
    },
    async rules() {
      const result = await request<unknown>({ path: '/v1/admin/risk/rules' });
      return finish(result, parseRiskRuleList);
    },
    async updateRule(code, patch) {
      const result = await request<unknown>({
        path: `/v1/admin/risk/rules/${encodeURIComponent(code)}`,
        method: 'POST',
        body: {
          ...(patch.action !== undefined ? { action: patch.action } : {}),
          ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
          ...(patch.threshold !== undefined ? { threshold: patch.threshold } : {}),
          ...(patch.windowHours !== undefined ? { windowHours: patch.windowHours } : {}),
          ...(patch.holdHours !== undefined ? { holdHours: patch.holdHours } : {}),
          expectedConfigVersion: patch.expectedConfigVersion,
          ...(patch.stepUp !== undefined ? { stepUp: patch.stepUp } : {}),
        },
      });
      return finish(result, parseRiskRule);
    },
  };
}

export interface MockRiskOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const NOT_FOUND: ApiError = { kind: 'not_found' };
const VALIDATION_FAILED: ApiError = {
  kind: 'validation',
  fields: { note: `Informe resolução, nota (${RESOLUTION_NOTE_MIN_LENGTH} a ${RESOLUTION_NOTE_MAX_LENGTH} caracteres) e a versão esperada.` },
};
const CASE_ALREADY_RESOLVED: ApiError = { kind: 'conflict', reason: 'case_already_resolved' };
const CASE_CONFLICT: ApiError = { kind: 'conflict', reason: 'case_conflict' };
const RESOLUTION_NOT_APPLICABLE: ApiError = { kind: 'conflict', reason: 'resolution_not_applicable' };
const DRIVER_SUSPEND_ROLE_REQUIRED: ApiError = { kind: 'driver_suspend_role_required' };
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const HOUR = 60 * 60 * 1000;

/** Mutável de propósito (o `resolve` do mock muda status/resolução/sujeito/contenções no lugar). */
type MockCase = { -readonly [K in keyof Omit<RiskCaseDetail, 'subject' | 'signals' | 'holds'>]: RiskCaseDetail[K] } & {
  subject: RiskCaseSubject | null;
  signals: RiskCaseSignal[];
  holds: RiskCaseHold[];
};

function seedCases(nowMs: number): MockCase[] {
  const ago = (hours: number) => new Date(nowMs - hours * HOUR).toISOString();
  const inHours = (hours: number) => new Date(nowMs + hours * HOUR).toISOString();
  return [
    {
      id: 'risk-case-1',
      subjectAccountId: 'b1b1b1b1-0000-4000-8000-000000000001',
      subjectKind: 'passenger',
      status: 'open',
      priority: 'high',
      openedAt: ago(26),
      openedBy: null,
      assignedTo: null,
      lastSignalAt: ago(2),
      signalCount: 2,
      resolvedAt: null,
      resolvedBy: null,
      resolution: null,
      resolutionNote: null,
      version: 1,
      subject: {
        id: 'b1b1b1b1-0000-4000-8000-000000000001',
        publicId: 'PAX-00231',
        accountType: 'passenger',
        status: 'active',
        email: 'passageiro.demo@example.com',
        fullName: 'Passageiro Demonstração',
        phone: '+5584999990001',
        blockedAt: null,
        driverStatus: null,
        suspendedAt: null,
      },
      signals: [
        {
          id: 'risk-signal-1',
          ruleCode: 'PAX_CANCEL_AFTER_ACCEPT',
          windowStart: ago(26),
          windowEnd: ago(2),
          observedValue: 5,
          thresholdApplied: 3,
          evidence: { tripIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] },
          createdAt: ago(2),
        },
        {
          id: 'risk-signal-2',
          ruleCode: 'ACC_SHARED_INSTALLATION',
          windowStart: ago(26),
          windowEnd: ago(2),
          observedValue: 3,
          thresholdApplied: 2,
          evidence: { relatedAccountIds: ['c2c2c2c2-0000-4000-8000-000000000002'] },
          createdAt: ago(2),
        },
      ],
      holds: [
        {
          id: 'risk-hold-1',
          kind: 'no_new_trips',
          ruleCode: 'PAX_CANCEL_AFTER_ACCEPT',
          startsAt: ago(2),
          expiresAt: inHours(22),
          releasedAt: null,
          releaseReason: null,
        },
      ],
    },
    {
      id: 'risk-case-2',
      subjectAccountId: 'd3d3d3d3-0000-4000-8000-000000000003',
      subjectKind: 'driver',
      status: 'in_review',
      priority: 'normal',
      openedAt: ago(70),
      openedBy: null,
      assignedTo: 'mock-admin-1',
      lastSignalAt: ago(48),
      signalCount: 1,
      resolvedAt: null,
      resolvedBy: null,
      resolution: null,
      resolutionNote: null,
      version: 1,
      subject: {
        id: 'd3d3d3d3-0000-4000-8000-000000000003',
        publicId: 'DRV-00118',
        accountType: 'driver',
        status: 'active',
        email: 'motorista.demo@example.com',
        fullName: 'Motorista Demonstração',
        phone: '+5584999990003',
        blockedAt: null,
        driverStatus: 'active',
        suspendedAt: null,
      },
      signals: [
        {
          id: 'risk-signal-3',
          ruleCode: 'DRV_PICKUP_CODE_EXHAUSTED',
          windowStart: ago(96),
          windowEnd: ago(48),
          observedValue: 4,
          thresholdApplied: 3,
          evidence: { tripIds: ['33333333-3333-4333-8333-333333333333'] },
          createdAt: ago(48),
        },
      ],
      holds: [],
    },
    {
      id: 'risk-case-3',
      subjectAccountId: 'b4b4b4b4-0000-4000-8000-000000000004',
      subjectKind: 'passenger',
      status: 'resolved',
      priority: 'normal',
      openedAt: ago(240),
      openedBy: null,
      assignedTo: null,
      lastSignalAt: ago(200),
      signalCount: 1,
      resolvedAt: ago(190),
      resolvedBy: 'mock-admin-1',
      resolution: 'dismissed',
      resolutionNote: 'Cliente confirmou por telefone; cancelamentos justificados por atraso do motorista.',
      version: 2,
      subject: {
        id: 'b4b4b4b4-0000-4000-8000-000000000004',
        publicId: 'PAX-00119',
        accountType: 'passenger',
        status: 'active',
        email: 'outro.passageiro@example.com',
        fullName: 'Outro Passageiro',
        phone: null,
        blockedAt: null,
        driverStatus: null,
        suspendedAt: null,
      },
      signals: [
        {
          id: 'risk-signal-4',
          ruleCode: 'PAX_CANCEL_AFTER_ACCEPT',
          windowStart: ago(240),
          windowEnd: ago(200),
          observedValue: 3,
          thresholdApplied: 3,
          evidence: { tripIds: ['44444444-4444-4444-8444-444444444444'] },
          createdAt: ago(200),
        },
      ],
      holds: [
        {
          id: 'risk-hold-2',
          kind: 'no_new_trips',
          ruleCode: 'PAX_CANCEL_AFTER_ACCEPT',
          startsAt: ago(200),
          expiresAt: ago(176),
          releasedAt: ago(190),
          releaseReason: 'cleared',
        },
      ],
    },
  ];
}

/** Ação de nascimento de cada código (migração 0051, `INSERT INTO risk_rules`) — nenhuma nasce `hold`,
 * nenhuma nasce `enabled`, nenhuma nasce com `threshold`/`windowHours`/`holdHours` (R2: limiar de
 * negócio nunca semeado). Mesma honestidade por modo do resto do painel: o mock começa exatamente como
 * o banco de produção começa. */
const SEED_RISK_RULE_ACTION: Readonly<Record<RiskRuleCode, RiskRuleAction>> = {
  ACC_MULTI_REGISTER_IP: 'signal',
  ACC_SHARED_INSTALLATION: 'case',
  ACC_TOKEN_REUSE: 'case',
  ACC_LOGIN_FAILURE_SPREAD: 'signal',
  PAX_CANCEL_AFTER_ACCEPT: 'case',
  PAX_QUOTE_FLOOD: 'signal',
  PAX_RATING_ABUSE: 'signal',
  DRV_CANCEL_AFTER_ACCEPT: 'case',
  DRV_PICKUP_CODE_EXHAUSTED: 'case',
  DRV_DISTANCE_MISMATCH: 'signal',
  PAIR_REPEATED_SHORT_TRIPS: 'signal',
  DRV_SAFETY_ALERTS: 'case',
  APP_SHARED_PHONE: 'signal',
  VEH_PLATE_REUSED: 'case',
};

function seedRiskRules(nowIso: string): RiskRule[] {
  // Mesma ordem do servidor real (`SELECT ... ORDER BY code`, `risk-rule-admin-repository.ts`) — a
  // lista acima segue a ordem do CHECK da migração, não a alfabética.
  return [...RISK_RULE_CODES]
    .sort((a, b) => a.localeCompare(b))
    .map((code) => ({
      code,
      action: SEED_RISK_RULE_ACTION[code],
      enabled: false,
      threshold: null,
      windowHours: null,
      holdHours: null,
      configVersion: '1',
      updatedBy: null,
      updatedAt: nowIso,
    }));
}

/** Mesma lógica de `ruleHoldBecomesActive` (domínio da API, `apps/api/src/domain/risk-rule.ts`) — vigia a
 * TRANSIÇÃO para `enabled=true AND action='hold'`, nunca o estado resultante isolado. Reimplementada aqui
 * porque o mock não importa a API; é um espelho de regra pura, não de I/O. */
function riskRuleHoldBecomesActive(current: Pick<RiskRule, 'action' | 'enabled'>, patch: Pick<RiskRulePatchInput, 'action' | 'enabled'>): boolean {
  const wasActive = current.enabled && current.action === 'hold';
  const nextAction = patch.action ?? current.action;
  const nextEnabled = patch.enabled ?? current.enabled;
  const willBeActive = nextEnabled && nextAction === 'hold';
  return willBeActive && !wasActive;
}

function toQueueItem(c: MockCase): RiskCaseQueueItem {
  return {
    id: c.id,
    subjectAccountId: c.subjectAccountId,
    subjectKind: c.subjectKind,
    status: c.status,
    priority: c.priority,
    openedAt: c.openedAt,
    lastSignalAt: c.lastSignalAt,
    signalCount: c.signalCount,
    resolvedAt: c.resolvedAt,
    resolution: c.resolution,
  };
}

/**
 * Mock EXPLÍCITO (nunca fallback silencioso). Ao contrário da fila LGPD (L0, que nasce vazia por ser
 * registro de pedido real), os casos do antifraude nascem de uma VARREDURA automática (§A5) que esta
 * fatia não constrói — por isso o mock semeia alguns casos de demonstração (mesmo padrão de
 * `safetyAlertMock.ts`), para a tela ter sinal, contenção e sujeito para mostrar.
 */
const RULE_VALIDATION_FAILED: ApiError = { kind: 'unknown', message: 'Dados inválidos. Confira os parâmetros e a versão esperada.' };

export function createMockRiskAdapter(options: MockRiskOptions): RiskPort {
  const now = options.now ?? (() => Date.now());
  const cases: MockCase[] = seedCases(now());
  const rules: RiskRule[] = seedRiskRules(new Date(now()).toISOString());
  const idempotency = new Map<string, { readonly fingerprint: string; readonly result: Result<ResolveRiskCaseResult> }>();

  function denied(): boolean {
    const role = options.role();
    return !role || !RISK_CASE_ROLES.includes(role);
  }

  // Sem fallback de papel (ver feedback_denied_fallback_role_precisa_ser_sempre_negado): `RISK_RULE_ROLES`
  // é só `dono`, e `!role` nega sessão ausente sem depender de escolher um valor "de mentirinha".
  function deniedForRules(): boolean {
    const role = options.role();
    return !role || !RISK_RULE_ROLES.includes(role);
  }

  return {
    async cases(input = {}) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const limit = input.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { ok: false, error: { kind: 'validation', fields: { limit: 'Inválido.' } } };
      let filtered = cases.filter((c) => {
        if (input.status !== undefined && c.status !== input.status) return false;
        if (input.priority !== undefined && c.priority !== input.priority) return false;
        if (input.subjectKind !== undefined && c.subjectKind !== input.subjectKind) return false;
        return true;
      });
      filtered = [...filtered].reverse(); // mais recente (ordem de abertura) primeiro
      let start = 0;
      if (input.cursor !== undefined) {
        const at = filtered.findIndex((c) => c.id === input.cursor);
        if (at === -1) return { ok: false, error: { kind: 'validation', fields: { cursor: 'Cursor inválido.' } } };
        start = at + 1;
      }
      const page = filtered.slice(start, start + limit);
      const nextCursor = start + limit < filtered.length ? page[page.length - 1]?.id ?? null : null;
      return { ok: true, data: { items: page.map(toQueueItem), nextCursor }, origin: 'mock' };
    },

    async caseDetail(caseId) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const found = cases.find((c) => c.id === caseId);
      if (!found) return { ok: false, error: NOT_FOUND };
      return { ok: true, data: { ...found, signals: [...found.signals], holds: [...found.holds] }, origin: 'mock' };
    },

    async resolveCase(caseId, input, idempotencyKey) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const note = typeof input.note === 'string' ? input.note.trim() : '';
      const resolutionValid = (RISK_CASE_RESOLUTIONS as readonly string[]).includes(input.resolution);
      const versionValid = Number.isInteger(input.expectedVersion) && input.expectedVersion >= 0;
      if (!resolutionValid || note.length < RESOLUTION_NOTE_MIN_LENGTH || note.length > RESOLUTION_NOTE_MAX_LENGTH || !versionValid) {
        return { ok: false, error: VALIDATION_FAILED };
      }

      const fingerprint = JSON.stringify({ caseId, resolution: input.resolution, note, expectedVersion: input.expectedVersion });
      const cached = idempotency.get(idempotencyKey);
      if (cached) return cached.fingerprint === fingerprint ? cached.result : { ok: false, error: { kind: 'conflict', reason: 'idempotency_key_reused' } };

      const found = cases.find((c) => c.id === caseId);
      if (!found) return { ok: false, error: NOT_FOUND };
      // `own_registration` (o admin é a mesma pessoa do sujeito) depende de identidade real do admin logado,
      // que o mock não modela — mesma lacuna de `adminPassengerMock.ts#block` (só o servidor real exercita isto).
      if (found.status === 'resolved') return { ok: false, error: CASE_ALREADY_RESOLVED };
      if (input.expectedVersion !== found.version) return { ok: false, error: CASE_CONFLICT };
      if (!resolutionAppliesTo(input.resolution, found.subjectKind)) return { ok: false, error: RESOLUTION_NOT_APPLICABLE };
      // `drivers_suspender_role` (0051): só `dono`/`revisor_documentos` suspendem — `operacao` tem acesso à
      // ROTA (está em `RISK_CASE_ROLES`) mas nunca a este efeito.
      if (input.resolution === 'suspended' && options.role() !== 'dono') {
        const result: Result<ResolveRiskCaseResult> = { ok: false, error: DRIVER_SUSPEND_ROLE_REQUIRED };
        idempotency.set(idempotencyKey, { fingerprint, result });
        return result;
      }

      const nowMs = now();
      const resolvedAtIso = new Date(nowMs).toISOString();
      found.status = 'resolved';
      found.resolution = input.resolution;
      found.resolutionNote = note;
      found.resolvedAt = resolvedAtIso;
      found.resolvedBy = 'mock-admin-1';
      found.version += 1;
      const releaseReason = input.resolution === 'blocked' || input.resolution === 'suspended' ? 'converted' : 'cleared';
      found.holds = found.holds.map((hold) => (hold.releasedAt === null ? { ...hold, releasedAt: resolvedAtIso, releaseReason } : hold));
      if (found.subject && input.resolution === 'blocked') found.subject = { ...found.subject, status: 'blocked', blockedAt: resolvedAtIso };
      if (found.subject && input.resolution === 'suspended') found.subject = { ...found.subject, driverStatus: 'suspended', suspendedAt: resolvedAtIso };

      const data: ResolveRiskCaseResult = { id: found.id, status: 'resolved', resolution: found.resolution, resolvedAt: resolvedAtIso, version: found.version };
      const result: Result<ResolveRiskCaseResult> = { ok: true, data, origin: 'mock' };
      idempotency.set(idempotencyKey, { fingerprint, result });
      return result;
    },

    async rules() {
      if (deniedForRules()) return { ok: false, error: FORBIDDEN };
      return { ok: true, data: rules.map((rule) => ({ ...rule })), origin: 'mock' };
    },

    async updateRule(code, patch) {
      if (deniedForRules()) return { ok: false, error: FORBIDDEN };
      const rule = rules.find((r) => r.code === code);
      if (!rule) return { ok: false, error: NOT_FOUND };

      // Mesma FORMA do `parseRulePatchBody` da API (`apps/api/src/domain/risk-rule.ts`) — inteiro positivo,
      // `holdHours` 1-168 (CHECK `risk_rules_hold_hours_range`, 0051). Nenhum valor RECOMENDADO aqui, só o
      // formato aceito.
      if (patch.threshold !== undefined && (!Number.isInteger(patch.threshold) || patch.threshold <= 0)) return { ok: false, error: RULE_VALIDATION_FAILED };
      if (patch.windowHours !== undefined && (!Number.isInteger(patch.windowHours) || patch.windowHours <= 0)) return { ok: false, error: RULE_VALIDATION_FAILED };
      if (patch.holdHours !== undefined && (!Number.isInteger(patch.holdHours) || patch.holdHours < 1 || patch.holdHours > 168)) return { ok: false, error: RULE_VALIDATION_FAILED };
      if (!/^[0-9]{1,19}$/.test(patch.expectedConfigVersion)) return { ok: false, error: RULE_VALIDATION_FAILED };

      if (patch.expectedConfigVersion !== rule.configVersion) return { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } };

      // Step-up CONDICIONAL (§A6): só quando a mudança LIGA uma regra `hold` — ANTES de qualquer CHECK de
      // negócio, mesma ordem do serviço real (`risk-rule-service.ts`): 404 → step-up → CHECK do banco.
      if (riskRuleHoldBecomesActive(rule, patch)) {
        if (!patch.stepUp) return { ok: false, error: { kind: 'conflict', reason: 'step_up_required' } };
        if (!patch.stepUp.password) return { ok: false, error: { kind: 'password_invalid' } };
        if (!/^[0-9]{6}$/.test(patch.stepUp.code)) return { ok: false, error: { kind: 'invalid_second_factor' } };
      }

      const nextAction = patch.action ?? rule.action;
      const nextEnabled = patch.enabled ?? rule.enabled;
      const nextThreshold = patch.threshold ?? rule.threshold;
      const nextWindowHours = patch.windowHours ?? rule.windowHours;
      const nextHoldHours = patch.holdHours ?? rule.holdHours;

      // Mesmos CHECKs do banco (`risk_rules_enabled_requires_config`/`risk_rules_hold_requires_duration`,
      // 0051) — nunca um limiar recomendado, só a FORMA da trava.
      if (nextEnabled && (nextThreshold === null || nextWindowHours === null)) {
        return { ok: false, error: { kind: 'conflict', reason: 'enabled_requires_config' } };
      }
      if (nextAction === 'hold' && nextHoldHours === null) {
        return { ok: false, error: { kind: 'conflict', reason: 'hold_requires_duration' } };
      }

      const index = rules.indexOf(rule);
      const updated: RiskRule = {
        ...rule,
        action: nextAction,
        enabled: nextEnabled,
        threshold: nextThreshold,
        windowHours: nextWindowHours,
        holdHours: nextHoldHours,
        configVersion: String(Number(rule.configVersion) + 1),
        updatedBy: 'mock-dono',
        updatedAt: new Date(now()).toISOString(),
      };
      rules[index] = updated;
      return { ok: true, data: { ...updated }, origin: 'mock' };
    },
  };
}
