/**
 * Situações de `payments` e `payment_refunds` — `docs/contrato-pagamento.md` §5.1/§5.2 (revisão 2:
 * paga ao pedir, sem `authorized`/captura separada — o cartão é cobrado na hora).
 */
import type { Id } from './index';

export type PaymentId = Id<'Payment'>;

// --- 5.1 Pagamento da corrida ---

export type PaymentStatus =
  | 'created'
  | 'pending'
  | 'in_review'
  | 'confirmed'
  | 'refused'
  | 'expired'
  | 'cancelled'
  | 'partially_refunded'
  | 'refunded';

export type PaymentTransitionResult =
  | { readonly ok: true; readonly state: PaymentStatus }
  | { readonly ok: false; readonly from: PaymentStatus; readonly to: PaymentStatus; readonly reason: string };

/** `expired`/`cancelled` voltam para `confirmed` — pagamento tardio (§3: "a verdade é o provedor"). */
export const PAYMENT_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  created: ['pending', 'confirmed', 'in_review', 'refused', 'expired'],
  pending: ['confirmed', 'refused', 'expired', 'cancelled'],
  in_review: ['confirmed', 'refused'],
  confirmed: ['partially_refunded', 'refunded'],
  partially_refunded: ['refunded'],
  expired: ['confirmed'],
  cancelled: ['confirmed'],
  refused: [],
  refunded: [],
};

const PAYMENT_TERMINAL: ReadonlySet<PaymentStatus> = new Set(['refused', 'refunded']);

export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[from].includes(to);
}

export function transitionPayment(from: PaymentStatus, to: PaymentStatus): PaymentTransitionResult {
  if (!canTransitionPayment(from, to)) return { ok: false, from, to, reason: `Transição de pagamento inválida: "${from}" → "${to}".` };
  return { ok: true, state: to };
}

/** Sem saída. `expired`/`cancelled` NÃO são terminais: podem receber pagamento tardio. */
export function isPaymentTerminal(status: PaymentStatus): boolean {
  return PAYMENT_TERMINAL.has(status);
}

/** Só `confirmed` libera o despacho (§5.1). */
export function canDispatchWithPayment(status: PaymentStatus): boolean {
  return status === 'confirmed';
}

// --- 5.2 Estorno ---

export type RefundStatus = 'requested' | 'confirmed' | 'refused' | 'unknown';

export type RefundTransitionResult =
  | { readonly ok: true; readonly state: RefundStatus }
  | { readonly ok: false; readonly from: RefundStatus; readonly to: RefundStatus; readonly reason: string };

export const REFUND_TRANSITIONS: Readonly<Record<RefundStatus, readonly RefundStatus[]>> = {
  requested: ['confirmed', 'refused', 'unknown'],
  unknown: ['confirmed', 'refused'],
  confirmed: [],
  refused: [],
};

export function canTransitionRefund(from: RefundStatus, to: RefundStatus): boolean {
  return REFUND_TRANSITIONS[from].includes(to);
}

export function transitionRefund(from: RefundStatus, to: RefundStatus): RefundTransitionResult {
  if (!canTransitionRefund(from, to)) return { ok: false, from, to, reason: `Transição de estorno inválida: "${from}" → "${to}".` };
  return { ok: true, state: to };
}

export function isRefundTerminal(status: RefundStatus): boolean {
  return status === 'confirmed' || status === 'refused';
}
