import type { PassengerBlock, PassengerUnblock } from './adminPassengerTypes';

/**
 * Validação das respostas do bloqueio/desbloqueio de passageiro (A-BLOQ) — mesmo padrão autocontido e
 * FALHA FECHADA de `adminTripResponses.ts`/`documentReviewResponses.ts`: formato fora do contrato nunca
 * vira dado na tela, vira `contract_mismatch` (ver `createHttpAdminPassengerAdapter`).
 */

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

type Obj = Readonly<Record<string, unknown>>;

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });

function isRecord(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function typeOf(value: unknown): string {
  if (value === undefined) return 'ausente';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'lista';
  if (value === '') return 'texto vazio';
  return typeof value === 'string' ? 'texto' : typeof value;
}

function text(source: Obj, name: string): Parsed<string> {
  const value = source[name];
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto, veio ${typeOf(value)}`);
}

function optionalText(source: Obj, name: string): Parsed<string | undefined> {
  const value = source[name];
  if (value === undefined || value === null) return ok(undefined);
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto ou ausente, veio ${typeOf(value)}`);
}

/** `POST /passengers/:id/block`. */
export function parsePassengerBlockResponse(raw: unknown): Parsed<PassengerBlock> {
  if (!isRecord(raw)) return fail(`bloqueio: esperado objeto, veio ${typeOf(raw)}`);
  const passengerId = text(raw, 'passengerId');
  if (!passengerId.ok) return fail(`bloqueio: ${passengerId.reason}`);
  if (raw['status'] !== 'blocked') return fail(`bloqueio: campo "status": esperado blocked (${typeOf(raw['status'])})`);
  const blockedAt = text(raw, 'blockedAt');
  if (!blockedAt.ok) return fail(`bloqueio: ${blockedAt.reason}`);
  const cancelledTripId = optionalText(raw, 'cancelledTripId');
  if (!cancelledTripId.ok) return fail(`bloqueio: ${cancelledTripId.reason}`);
  return ok({
    passengerId: passengerId.value,
    status: 'blocked',
    blockedAt: blockedAt.value,
    ...(cancelledTripId.value !== undefined ? { cancelledTripId: cancelledTripId.value } : {}),
  });
}

/** `POST /passengers/:id/unblock`. */
export function parsePassengerUnblockResponse(raw: unknown): Parsed<PassengerUnblock> {
  if (!isRecord(raw)) return fail(`desbloqueio: esperado objeto, veio ${typeOf(raw)}`);
  const passengerId = text(raw, 'passengerId');
  if (!passengerId.ok) return fail(`desbloqueio: ${passengerId.reason}`);
  if (raw['status'] !== 'active') return fail(`desbloqueio: campo "status": esperado active (${typeOf(raw['status'])})`);
  const unblockedAt = text(raw, 'unblockedAt');
  if (!unblockedAt.ok) return fail(`desbloqueio: ${unblockedAt.reason}`);
  return ok({ passengerId: passengerId.value, status: 'active', unblockedAt: unblockedAt.value });
}
