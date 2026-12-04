/**
 * Regras puras do bloqueio/desbloqueio de passageiro pelo painel (A-BLOQ, `docs/itens-abertos.md` bloco 8).
 * Sem I/O. Limites = os CHECKs da 0048: `accounts_block_reason_len` (10..500, mesma cota de
 * `drivers_suspension_reason_len`, 0024) — validar aqui antes do SQL faz da restrição do banco a última
 * linha de defesa, nunca a primeira.
 */
import { hasControlCharacter, isUuid } from './driver-onboarding.js';

export const BLOCK_REASON_MIN = 10;
export const BLOCK_REASON_MAX = 500;
export const IDEMPOTENCY_KEY_MAX = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `{ reason }`. `null` = `400 validation_failed` (ausente, fora da faixa, ou com caractere de controle). */
export function parseBlockBody(body: unknown): { readonly reason: string } | null {
  if (!isRecord(body)) return null;
  const { reason } = body;
  if (typeof reason !== 'string') return null;
  const trimmed = reason.trim();
  if (trimmed.length < BLOCK_REASON_MIN || trimmed.length > BLOCK_REASON_MAX) return null;
  if (hasControlCharacter(trimmed)) return null;
  return { reason: trimmed };
}

/** Cabeçalho `Idempotency-Key`: 1..200, sem caractere de controle. `null` = `400 idempotency_key_required`. */
export function parseIdempotencyKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim();
  return key.length >= 1 && key.length <= IDEMPOTENCY_KEY_MAX && !hasControlCharacter(key) ? key : null;
}

export function parsePassengerId(value: unknown): string | null {
  return isUuid(value) ? value.toLowerCase() : null;
}
