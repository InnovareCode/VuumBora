import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import type { AdminPassengerPort } from './adminPassenger';
import { ADMIN_PASSENGER_ROLES, BLOCK_REASON_MAX_LENGTH, BLOCK_REASON_MIN_LENGTH, type PassengerBlock, type PassengerUnblock } from './adminPassengerTypes';

/**
 * Mock EXPLÍCITO do bloqueio de passageiro (nunca fallback silencioso — ver `src/api/index.ts`). Mesmas
 * regras do serviço real (`passenger-moderation-service.ts`): já bloqueado devolve o bloqueio ORIGINAL,
 * já desbloqueado devolve a reversão ORIGINAL, SEM step-up.
 *
 * `cancelActiveTripForPassenger` (de `createMockAdminTripHandle`): ao bloquear, cancela a corrida não
 * terminal do mesmo passageiro na mesma fatia de corridas que `AdminTripPort` já mostra — sem isto, bloquear
 * pelo painel em modo mock "funcionaria" sem a corrida realmente sumir da lista, o que é dado falso (regra
 * do MockBadge: o mock tem que se comportar como o real, não só devolver 200).
 */

export interface MockAdminPassengerOptions {
  /** Papel de quem chama, lido a CADA chamada — o 403 por papel aparece igual ao do servidor. */
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
  readonly cancelActiveTripForPassenger: (passengerId: string, reason: string) => string | null;
}

interface MockPassengerAccount {
  status: 'active' | 'blocked';
  blockedAtMs?: number;
  unblockedAtMs?: number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const AUTO_CANCEL_REASON = 'Corrida cancelada automaticamente: passageiro bloqueado no painel.';

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function createMockAdminPassengerAdapter(options: MockAdminPassengerOptions): AdminPassengerPort {
  const now = options.now ?? (() => Date.now());
  const accounts = new Map<string, MockPassengerAccount>();
  const idempotency = new Map<string, Result<unknown>>();

  function denied(): boolean {
    return !ADMIN_PASSENGER_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }

  function accountOf(passengerId: string): MockPassengerAccount {
    const existing = accounts.get(passengerId);
    if (existing) return existing;
    const created: MockPassengerAccount = { status: 'active' };
    accounts.set(passengerId, created);
    return created;
  }

  return {
    async block(passengerId, input, idempotencyKey) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const cached = idempotency.get(idempotencyKey);
      if (cached) return cached as Result<PassengerBlock>;

      const reason = input.reason.trim();
      if (reason.length < BLOCK_REASON_MIN_LENGTH || reason.length > BLOCK_REASON_MAX_LENGTH) {
        return { ok: false, error: { kind: 'validation', fields: { reason: `Informe o motivo (${BLOCK_REASON_MIN_LENGTH} a ${BLOCK_REASON_MAX_LENGTH} caracteres).` } } };
      }

      const account = accountOf(passengerId);
      let data: PassengerBlock;
      if (account.status === 'blocked') {
        // Já bloqueado: devolve o bloqueio ORIGINAL, sem cancelar corrida de novo.
        data = { passengerId, status: 'blocked', blockedAt: iso(account.blockedAtMs!) };
      } else {
        account.status = 'blocked';
        account.blockedAtMs = now();
        const cancelledTripId = options.cancelActiveTripForPassenger(passengerId, AUTO_CANCEL_REASON);
        data = { passengerId, status: 'blocked', blockedAt: iso(account.blockedAtMs), ...(cancelledTripId ? { cancelledTripId } : {}) };
      }
      const result: Result<PassengerBlock> = { ok: true, data, origin: 'mock' };
      idempotency.set(idempotencyKey, result);
      return result;
    },

    async unblock(passengerId, idempotencyKey) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const cached = idempotency.get(idempotencyKey);
      if (cached) return cached as Result<PassengerUnblock>;

      const account = accountOf(passengerId);
      if (account.status === 'active' && account.unblockedAtMs !== undefined) {
        // Já desbloqueado: devolve a reversão ORIGINAL.
        const result: Result<PassengerUnblock> = { ok: true, data: { passengerId, status: 'active', unblockedAt: iso(account.unblockedAtMs) }, origin: 'mock' };
        idempotency.set(idempotencyKey, result);
        return result;
      }
      if (account.status !== 'blocked') {
        return { ok: false, error: { kind: 'conflict', reason: 'passenger_not_blocked' } };
      }
      account.status = 'active';
      account.unblockedAtMs = now();
      const result: Result<PassengerUnblock> = { ok: true, data: { passengerId, status: 'active', unblockedAt: iso(account.unblockedAtMs) }, origin: 'mock' };
      idempotency.set(idempotencyKey, result);
      return result;
    },
  };
}
