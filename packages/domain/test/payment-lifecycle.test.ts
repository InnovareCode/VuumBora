/**
 * Situações de pagamento (§5.1) e estorno (§5.2) — `docs/contrato-pagamento.md` revisão 2.
 * Cobre toda transição listada E toda combinação fora da tabela (recusada).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  canDispatchWithPayment,
  canTransitionPayment,
  canTransitionRefund,
  isPaymentTerminal,
  isRefundTerminal,
  PAYMENT_TRANSITIONS,
  REFUND_TRANSITIONS,
  transitionPayment,
  transitionRefund,
} from '../src/payment-lifecycle';
import type { PaymentStatus, RefundStatus } from '../src/payment-lifecycle';

const PAYMENT_STATUSES: readonly PaymentStatus[] = [
  'created',
  'pending',
  'in_review',
  'confirmed',
  'refused',
  'expired',
  'cancelled',
  'partially_refunded',
  'refunded',
];

const PAYMENT_TERMINAL: readonly PaymentStatus[] = ['refused', 'refunded'];

describe('transitionPayment / canTransitionPayment — §5.1', () => {
  test('cada transição listada é aceita', () => {
    for (const from of PAYMENT_STATUSES) {
      for (const to of PAYMENT_TRANSITIONS[from]) {
        assert.equal(canTransitionPayment(from, to), true, `${from} -> ${to}`);
        assert.deepEqual(transitionPayment(from, to), { ok: true, state: to });
      }
    }
  });

  test('toda combinação fora da tabela é recusada', () => {
    let refusedCount = 0;
    for (const from of PAYMENT_STATUSES) {
      for (const to of PAYMENT_STATUSES) {
        if (PAYMENT_TRANSITIONS[from].includes(to)) continue;
        assert.equal(canTransitionPayment(from, to), false, `${from} -> ${to}`);
        const result = transitionPayment(from, to);
        assert.equal(result.ok, false);
        refusedCount += 1;
      }
    }
    const listedCount = PAYMENT_STATUSES.reduce((total, from) => total + PAYMENT_TRANSITIONS[from].length, 0);
    assert.equal(refusedCount, PAYMENT_STATUSES.length * PAYMENT_STATUSES.length - listedCount);
  });

  test('terminais: só refused e refunded (expired/cancelled podem receber pagamento tardio)', () => {
    for (const status of PAYMENT_STATUSES) assert.equal(isPaymentTerminal(status), PAYMENT_TERMINAL.includes(status), status);
    assert.deepEqual(PAYMENT_TRANSITIONS.expired, ['confirmed']);
    assert.deepEqual(PAYMENT_TRANSITIONS.cancelled, ['confirmed']);
  });

  test('canDispatchWithPayment: só confirmed', () => {
    for (const status of PAYMENT_STATUSES) assert.equal(canDispatchWithPayment(status), status === 'confirmed', status);
  });

  test('created: pode ir a pending (Pix), confirmed (cartão cobrado na hora), in_review, refused ou expired', () => {
    assert.deepEqual([...PAYMENT_TRANSITIONS.created].sort(), ['confirmed', 'expired', 'in_review', 'pending', 'refused']);
  });

  test('confirmed só sai por estorno — nunca volta a pending/created', () => {
    assert.deepEqual([...PAYMENT_TRANSITIONS.confirmed].sort(), ['partially_refunded', 'refunded']);
  });
});

const REFUND_STATUSES: readonly RefundStatus[] = ['requested', 'confirmed', 'refused', 'unknown'];

describe('transitionRefund / canTransitionRefund — §5.2', () => {
  test('cada transição listada é aceita', () => {
    for (const from of REFUND_STATUSES) {
      for (const to of REFUND_TRANSITIONS[from]) {
        assert.equal(canTransitionRefund(from, to), true, `${from} -> ${to}`);
        assert.deepEqual(transitionRefund(from, to), { ok: true, state: to });
      }
    }
  });

  test('toda combinação fora da tabela é recusada', () => {
    for (const from of REFUND_STATUSES) {
      for (const to of REFUND_STATUSES) {
        if (REFUND_TRANSITIONS[from].includes(to)) continue;
        assert.equal(canTransitionRefund(from, to), false, `${from} -> ${to}`);
        assert.equal(transitionRefund(from, to).ok, false);
      }
    }
  });

  test('terminais: confirmed e refused', () => {
    for (const status of REFUND_STATUSES) assert.equal(isRefundTerminal(status), status === 'confirmed' || status === 'refused', status);
  });

  test('unknown nunca volta a requested, só confirmed/refused', () => {
    assert.deepEqual([...REFUND_TRANSITIONS.unknown].sort(), ['confirmed', 'refused']);
  });
});
