/**
 * Adaptador `http` de `SafetyPort` (M5 §8): `POST /v1/trips/:id/sos` (passageiro) e `POST /v1/driver/trips/:id/sos`
 * (motorista). Mesmo corpo e mesma resposta dos dois lados; só o caminho muda. Catálogo espelhado de
 * `apps/api/src/trips/relation-route.ts`.
 *
 * Discar 190 não passa por aqui: é da tela, sempre antes, e não depende da rede (PP-11).
 */
import type { TripId } from '@vuumbora/domain';
import { createAuthedRequester, type AuthedHttpOptions } from '../http/authed-requester';
import type { Result } from '../index';
import { fieldsOfCatalog, type ErrorCatalog } from '../server-error';
import type { SafetyAlertInput, SafetyAlertResult, SafetyPort } from './types';

export const SAFETY_ALERT_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  idempotency_key_required: { status: 400, message: 'Informe o cabeçalho Idempotency-Key.' },
  not_found: { status: 404, message: 'Corrida não encontrada.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave de idempotência já foi usada com outro conteúdo.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

const FIELDS = fieldsOfCatalog(SAFETY_ALERT_ERRORS);

export interface SafetyHttpOptions extends AuthedHttpOptions {
  readonly role: 'passenger' | 'driver';
}

function parseAlert(value: unknown): SafetyAlertResult | null {
  const alertId = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)['alertId'] : undefined;
  return typeof alertId === 'string' ? { alertId } : null;
}

export function createSafetyHttpAdapter(options: SafetyHttpOptions): SafetyPort {
  const request = createAuthedRequester(options, 'createSafetyHttpAdapter');
  const base = options.role === 'driver' ? '/v1/driver/trips' : '/v1/trips';
  return {
    raiseAlert: (tripId: TripId, input: SafetyAlertInput, idempotencyKey: string) =>
      request({
        method: 'POST',
        path: `${base}/${encodeURIComponent(tripId)}/sos`,
        body: input.point ? { point: { latitude: input.point.latitude, longitude: input.point.longitude } } : {},
        fields: FIELDS,
        parse: parseAlert,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
  };
}

const RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000];
const RETRYABLE: ReadonlySet<string> = new Set(['network', 'unavailable', 'rate_limited', 'unknown']);

/**
 * Insiste no alerta enquanto a falha for passageira (rede, servidor fora, limite). Repete com a MESMA chave e o MESMO
 * corpo: se a primeira tentativa chegou e só a resposta se perdeu, o servidor devolve o mesmo alerta, nunca um segundo.
 */
export async function raiseAlertWithRetry(
  port: SafetyPort,
  tripId: TripId,
  input: SafetyAlertInput,
  idempotencyKey: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Result<SafetyAlertResult>> {
  let result = await port.raiseAlert(tripId, input, idempotencyKey);
  for (const delayMs of RETRY_DELAYS_MS) {
    if (result.ok || !RETRYABLE.has(result.error.kind)) return result;
    await wait(delayMs);
    result = await port.raiseAlert(tripId, input, idempotencyKey);
  }
  return result;
}
