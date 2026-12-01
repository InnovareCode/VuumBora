/**
 * Mock de `SafetyPort` (M5 §8) — compartilhado pelos adaptadores de passageiro e motorista, no
 * mesmo espírito do idempotency cache: a lógica (quem pode alertar por esta corrida + idempotência)
 * é IGUAL dos dois lados, só a checagem de "é minha corrida" muda (passageiro sempre vê a própria;
 * motorista só se for o atribuído, A3). Por isso `canAlert` é injetado por quem instancia, em vez de
 * este módulo decidir.
 *
 * **Discar primeiro não é desta porta** (PP-11): o `tel:190` é responsabilidade da TELA, antes de
 * qualquer chamada aqui — este mock só registra o alerta em paralelo, como o servidor fará.
 */
import { createIdempotencyCache, fingerprint } from './idempotency';
import { failWith, notFound, safetyConflict, succeed } from './result';
import type { Result } from '../index';
import type { SafetyAlertInput, SafetyAlertResult, SafetyPort } from './types';
import type { TripId } from '@vuumbora/domain';

export interface MockSafetyOptions {
  readonly nextId?: () => string;
  /** `true` se quem chama pode alertar por esta corrida (existência + visibilidade, ex. A3). */
  readonly canAlert: (tripId: TripId) => boolean;
}

export function createMockSafetyPort(options: MockSafetyOptions): SafetyPort {
  let counter = 0;
  const nextId = options.nextId ?? (() => `alert-${++counter}`);
  const cache = createIdempotencyCache<Result<SafetyAlertResult>>();

  async function raiseAlert(tripId: TripId, input: SafetyAlertInput, idempotencyKey: string): Promise<Result<SafetyAlertResult>> {
    const body = fingerprint({ tripId, ...input });
    const cached = cache.get(idempotencyKey);
    // A4: mesma chave, corpo diferente, é conflito — nunca reaproveita em silêncio (mesmo padrão de
    // `request`/`cancel`/`accept` em `passenger`/`driver`/mock-adapter.ts).
    if (cached) return cached.fingerprint === body ? cached.result : failWith(safetyConflict('idempotency_key_reused'));

    const result = options.canAlert(tripId) ? succeed({ alertId: nextId() }) : failWith(notFound());
    cache.set(idempotencyKey, body, result);
    return result;
  }

  return { raiseAlert };
}
