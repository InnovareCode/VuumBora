import type { AdminRole } from './types';

/**
 * Bloqueio/desbloqueio de CONTA de passageiro pelo painel — A-BLOQ (`docs/itens-abertos.md` bloco 8).
 *
 * ESPELHO manual do que `apps/api/src/routes/admin-passenger-route.ts` devolve de verdade (mesma razão de
 * não importar `@vuumbora/api-client` em runtime que `documentReviewTypes.ts` já documenta).
 *
 *   POST /v1/admin/passengers/:id/block    { reason }   → { passengerId, status: 'blocked', blockedAt, cancelledTripId? }
 *   POST /v1/admin/passengers/:id/unblock  {}           → { passengerId, status: 'active', unblockedAt }
 *
 * Papel: `dono`/`operacao` — os VALORES batem com `ADMIN_TRIP_ROLES`/`canOperateTrips` (mesma matriz
 * declarada no cabeçalho de `services/passenger-moderation-service.ts`), espelhado aqui como o resto do
 * pacote faz, não importado. SEM step-up (decisão de CASO, não de configuração — mesma régua do serviço).
 * Toda mutação manda `Idempotency-Key`.
 */
export const ADMIN_PASSENGER_ROLES: readonly AdminRole[] = ['dono', 'operacao'];

export function canModeratePassengers(role: AdminRole | null | undefined): boolean {
  return !!role && ADMIN_PASSENGER_ROLES.includes(role);
}

export interface BlockPassengerInput {
  readonly reason: string;
}

/** Limites do CHECK `accounts_block_reason_len` (migração 0048), espelhados aqui. */
export const BLOCK_REASON_MIN_LENGTH = 10;
export const BLOCK_REASON_MAX_LENGTH = 500;

export interface PassengerBlock {
  readonly passengerId: string;
  readonly status: 'blocked';
  readonly blockedAt: string;
  /**
   * Presente só quando havia uma corrida NÃO terminal do passageiro no instante do bloqueio — ela foi
   * cancelada na MESMA transação (ver o cabeçalho do serviço, decisão sobre corrida em andamento).
   */
  readonly cancelledTripId?: string;
}

export interface PassengerUnblock {
  readonly passengerId: string;
  readonly status: 'active';
  readonly unblockedAt: string;
}

/**
 * `code` de validação → campo do formulário. A rota manda só `{ code, message }` (sem `fields`) — mesmo
 * padrão de `ADMIN_TRIP_FIELD_BY_CODE`/`DOCUMENT_REVIEW_FIELD_BY_CODE`.
 */
export const ADMIN_PASSENGER_FIELD_BY_CODE: Readonly<Record<string, string>> = {
  validation_failed: 'reason',
};
