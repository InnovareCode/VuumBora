/**
 * Regras puras do caso humano do antifraude — fase A2 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §A2/§A4/§A6).
 * Sem I/O. Limites = os CHECKs da migração 0051: `risk_cases_resolution_note_len` (10..500, mesma cota de
 * `accounts_block_reason_len`/`drivers_suspension_reason_len`) e `risk_cases_version_positive` (`version >= 1`).
 *
 * Escopo desta fatia: listar a fila (filtro por situação/prioridade/sujeito) e o `resolve`. Abrir caso à mão
 * (`POST /risk/cases`), assumir (`assign`) e liberar contenção (`holds/:id/release`) são A3, fora daqui.
 */
import { hasControlCharacter, isUuid } from './driver-onboarding.js';
import type { AdminRole } from './admin.js';

export const RISK_CASE_STATUSES = ['open', 'in_review', 'resolved'] as const;
export type RiskCaseStatus = (typeof RISK_CASE_STATUSES)[number];

export const RISK_CASE_PRIORITIES = ['normal', 'high'] as const;
export type RiskCasePriority = (typeof RISK_CASE_PRIORITIES)[number];

export const RISK_SUBJECT_KINDS = ['passenger', 'driver'] as const;
export type RiskSubjectKind = (typeof RISK_SUBJECT_KINDS)[number];

/** Espelha `risk_cases_resolution_valid` (0051). */
export const RISK_CASE_RESOLUTIONS = ['dismissed', 'warned', 'blocked', 'suspended', 'hold_released'] as const;
export type RiskCaseResolution = (typeof RISK_CASE_RESOLUTIONS)[number];

export const RESOLUTION_NOTE_MIN = 10;
export const RESOLUTION_NOTE_MAX = 500;
export const QUEUE_DEFAULT_LIMIT = 20;
export const QUEUE_MAX_LIMIT = 50;
/** Teto do tipo `INTEGER` do Postgres (`risk_cases.version`) — PG-51: "só dígitos" não garante caber no tipo numérico. */
export const MAX_POSTGRES_INT4 = 2147483647;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface RiskCaseQueueQuery {
  readonly status: RiskCaseStatus | null;
  readonly priority: RiskCasePriority | null;
  readonly subjectKind: RiskSubjectKind | null;
  readonly cursor: string | null;
  readonly limit: number;
}

/** `?status&priority&subjectKind&cursor&limit`. `null` = `400 invalid_query`. */
export function parseQueueQuery(query: unknown): RiskCaseQueueQuery | null {
  if (!isRecord(query)) return null;
  const { status, priority, subjectKind, cursor, limit } = query;
  if (status !== undefined && (typeof status !== 'string' || !(RISK_CASE_STATUSES as readonly string[]).includes(status))) return null;
  if (priority !== undefined && (typeof priority !== 'string' || !(RISK_CASE_PRIORITIES as readonly string[]).includes(priority))) return null;
  if (subjectKind !== undefined && (typeof subjectKind !== 'string' || !(RISK_SUBJECT_KINDS as readonly string[]).includes(subjectKind))) return null;
  if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 500)) return null;
  let parsedLimit = QUEUE_DEFAULT_LIMIT;
  if (limit !== undefined) {
    if (typeof limit !== 'string' || !/^\d{1,3}$/.test(limit)) return null;
    parsedLimit = Number(limit);
    if (parsedLimit < 1 || parsedLimit > QUEUE_MAX_LIMIT) return null;
  }
  return {
    status: (status as RiskCaseStatus | undefined) ?? null,
    priority: (priority as RiskCasePriority | undefined) ?? null,
    subjectKind: (subjectKind as RiskSubjectKind | undefined) ?? null,
    cursor: (cursor as string | undefined) ?? null,
    limit: parsedLimit,
  };
}

export function parseCaseId(value: unknown): string | null {
  return isUuid(value) ? value.toLowerCase() : null;
}

export function parseHoldId(value: unknown): string | null {
  return isUuid(value) ? value.toLowerCase() : null;
}

export interface OpenCaseInput {
  readonly subjectAccountId: string;
  readonly note: string;
}

/**
 * `POST /risk/cases` (§A6, abrir à mão): `{ subjectAccountId, note }`. Mesma cota de nota de
 * `ResolveCaseInput` — mas aqui é o CONTEXTO da denúncia (por que alguém acha que este sujeito merece
 * revisão), nunca a conduta decidida. `null` = `400 validation_failed`.
 */
export function parseOpenCaseBody(body: unknown): OpenCaseInput | null {
  if (!isRecord(body)) return null;
  const { subjectAccountId, note } = body;
  if (typeof subjectAccountId !== 'string' || !isUuid(subjectAccountId)) return null;
  if (typeof note !== 'string') return null;
  const trimmedNote = note.trim();
  if (trimmedNote.length < RESOLUTION_NOTE_MIN || trimmedNote.length > RESOLUTION_NOTE_MAX) return null;
  if (hasControlCharacter(trimmedNote)) return null;
  return { subjectAccountId: subjectAccountId.toLowerCase(), note: trimmedNote };
}

export interface ReleaseHoldInput {
  readonly note: string;
}

/** `POST /risk/holds/:id/release` (§A6): `{ note }`. Mesma cota de nota das demais. `null` = `400 validation_failed`. */
export function parseReleaseHoldBody(body: unknown): ReleaseHoldInput | null {
  if (!isRecord(body)) return null;
  const { note } = body;
  if (typeof note !== 'string') return null;
  const trimmedNote = note.trim();
  if (trimmedNote.length < RESOLUTION_NOTE_MIN || trimmedNote.length > RESOLUTION_NOTE_MAX) return null;
  if (hasControlCharacter(trimmedNote)) return null;
  return { note: trimmedNote };
}

export interface ResolveCaseInput {
  readonly resolution: RiskCaseResolution;
  readonly note: string;
  readonly expectedVersion: number;
}

/**
 * `{ resolution, note, expectedVersion }` (§A6). `note` é a mesma cota de `accounts_block_reason_len` —
 * dobra como `reason` de `blockPassenger`/`suspend` quando a resolução aciona um dos dois. `null` =
 * `400 validation_failed`.
 */
export function parseResolveBody(body: unknown): ResolveCaseInput | null {
  if (!isRecord(body)) return null;
  const { resolution, note, expectedVersion } = body;
  if (typeof resolution !== 'string' || !(RISK_CASE_RESOLUTIONS as readonly string[]).includes(resolution)) return null;
  if (typeof note !== 'string') return null;
  const trimmedNote = note.trim();
  if (trimmedNote.length < RESOLUTION_NOTE_MIN || trimmedNote.length > RESOLUTION_NOTE_MAX) return null;
  if (hasControlCharacter(trimmedNote)) return null;
  if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) return null;
  if (expectedVersion < 1 || expectedVersion > MAX_POSTGRES_INT4) return null;
  return { resolution: resolution as RiskCaseResolution, note: trimmedNote, expectedVersion };
}

/**
 * `blocked` só serve a passageiro; `suspended` só serve a motorista (§A6, erro `resolution_not_applicable`).
 * `dismissed`/`warned`/`hold_released` não têm efeito sobre a conta, servem aos dois.
 */
export function isResolutionApplicable(resolution: RiskCaseResolution, subjectKind: RiskSubjectKind): boolean {
  if (resolution === 'blocked') return subjectKind === 'passenger';
  if (resolution === 'suspended') return subjectKind === 'driver';
  return true;
}

/**
 * `suspended` chama `suspendWithClient` (0024/0025), e o gatilho `drivers_suspender_role` recusa
 * `suspended_by` fora de `dono`/`revisor_documentos` NO BANCO, para QUALQUER chamador — inclusive esta
 * rota, cujo papel geral (§A6) é `dono`/`operacao`. `blocked` (passageiro) não tem gatilho equivalente:
 * bloquear conta de passageiro sempre foi `dono`/`operacao` (A-BLOQ). Checar aqui, ANTES de chamar o
 * serviço, troca um 503 (erro do Postgres sem tradução) por um 403 claro.
 */
export const DRIVER_SUSPEND_ROLES: readonly AdminRole[] = ['dono', 'revisor_documentos'];

export function isRoleAllowedForResolution(resolution: RiskCaseResolution, role: AdminRole): boolean {
  if (resolution === 'suspended') return (DRIVER_SUSPEND_ROLES as readonly string[]).includes(role);
  return true;
}
