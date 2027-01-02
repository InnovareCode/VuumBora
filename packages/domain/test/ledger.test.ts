/**
 * Livro-caixa — `docs/contrato-pagamento.md` §6 (revisão 2). Os 12 tipos de `ledger_journals.kind`
 * (§6.3), cada um com chave de idempotência pelo fato e soma zero. O assembler genérico
 * (`assembleLedgerJournal`/`buildLedgerLine`) é testado direto, porque os builders públicos, por
 * construção, nunca produzem linha desbalanceada a partir de um fato consistente.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  assembleLedgerJournal,
  buildAdjustmentJournal,
  buildEarningReleasedJournal,
  buildGatewayFeeJournal,
  buildLedgerLine,
  buildPaymentConfirmedJournal,
  buildPayoutFeeJournal,
  buildRefundAfterCompletionJournal,
  buildRefundBeforeCompletionJournal,
  buildSettlementJournal,
  buildTripCompletedJournal,
  buildWithdrawalFailedJournal,
  buildWithdrawalPaidJournal,
  buildWithdrawalRequestedJournal,
} from '../src/ledger';
import { calculatePaymentSplit } from '../src/payment-split';
import type { DriverId, TripId } from '../src/index';
import type { PaymentId } from '../src/payment-lifecycle';

const DRIVER_ID = 'driver-1' as DriverId;
const PAYMENT_ID = 'payment-1' as PaymentId;
const TRIP_ID = 'trip-1' as TripId;
const PROVIDER = 'FAKE';
const ENVIRONMENT = 'SANDBOX';

function sum(lines: readonly { amountCents: number }[]): number {
  return lines.reduce((total, line) => total + line.amountCents, 0);
}

describe('assembleLedgerJournal / buildLedgerLine — assembler genérico', () => {
  test('recusa lançamento desbalanceado (trava de soma zero)', () => {
    assert.throws(
      () => assembleLedgerJournal('teste:desbalanceado', [buildLedgerLine('gateway_fee_expense', 1_000), buildLedgerLine('platform_cash', -999)]),
      RangeError,
    );
  });

  test('recusa menos de 2 linhas', () => {
    assert.throws(() => assembleLedgerJournal('teste:uma-linha', [buildLedgerLine('platform_cash', 1_000)]), RangeError);
  });

  test('valor zero vira null (nenhuma linha zerada chega ao lançamento)', () => {
    assert.equal(buildLedgerLine('platform_cash', 0), null);
  });

  test('cada conta exige exatamente o campo do §6.2, nem mais nem menos', () => {
    assert.throws(() => buildLedgerLine('gateway_clearing', 100), RangeError, 'gateway_clearing sem provider/environment');
    assert.throws(() => buildLedgerLine('trip_escrow', 100), RangeError, 'trip_escrow sem paymentId');
    assert.throws(() => buildLedgerLine('driver_pending', 100), RangeError, 'driver_pending sem driverId');
    assert.throws(() => buildLedgerLine('platform_revenue', 100, { driverId: DRIVER_ID }), RangeError, 'platform_revenue não aceita driverId');
    assert.ok(buildLedgerLine('gateway_clearing', 100, { provider: PROVIDER, environment: ENVIRONMENT }));
  });
});

describe('payment_confirmed — gateway_clearing +A · trip_escrow −A', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildPaymentConfirmedJournal({ paymentId: PAYMENT_ID, provider: PROVIDER, environment: ENVIRONMENT, amountCents: 2_000 });
    assert.equal(journal.idempotencyKey, `payment:${PAYMENT_ID}:confirmed`);
    assert.equal(sum(journal.lines), 0);
    assert.equal(journal.lines.length, 2);
  });

  test('recusa amountCents <= 0', () => {
    assert.throws(() => buildPaymentConfirmedJournal({ paymentId: PAYMENT_ID, provider: PROVIDER, environment: ENVIRONMENT, amountCents: 0 }), RangeError);
  });
});

describe('gateway_fee — gateway_fee_expense +T · gateway_clearing −T', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildGatewayFeeJournal({ paymentId: PAYMENT_ID, provider: PROVIDER, environment: ENVIRONMENT, feeCents: 90 });
    assert.equal(journal.idempotencyKey, `payment:${PAYMENT_ID}:gateway_fee`);
    assert.equal(sum(journal.lines), 0);
  });
});

describe('trip_completed — trip_escrow +A · platform_revenue −F · driver_pending[D] −N', () => {
  test('soma zero, devolve o split usado (mesma conta de calculatePaymentSplit)', () => {
    const journal = buildTripCompletedJournal({ tripId: TRIP_ID, paymentId: PAYMENT_ID, driverId: DRIVER_ID, amountCents: 2_000, commissionBp: 2_000 });
    assert.equal(journal.idempotencyKey, `trip:${TRIP_ID}:completed`);
    assert.equal(sum(journal.lines), 0);
    assert.deepEqual(journal.split, calculatePaymentSplit(2_000, 2_000));
  });

  test('comissão 0%: sem linha de platform_revenue (valor zero não entra)', () => {
    const journal = buildTripCompletedJournal({ tripId: TRIP_ID, paymentId: PAYMENT_ID, driverId: DRIVER_ID, amountCents: 2_000, commissionBp: 0 });
    assert.ok(!journal.lines.some((line) => line.account === 'platform_revenue'));
  });
});

describe('refund_before_completion — trip_escrow +R · gateway_clearing −R', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildRefundBeforeCompletionJournal({ refundId: 'refund-1', paymentId: PAYMENT_ID, provider: PROVIDER, environment: ENVIRONMENT, refundAmountCents: 1_000 });
    assert.equal(journal.idempotencyKey, 'refund:refund-1:confirmed');
    assert.equal(sum(journal.lines), 0);
  });
});

describe('refund_after_completion — fecha a comissão na última parcela (telescopagem)', () => {
  test('3 parcelas de 333 sobre amount=999/bp=333 (não divide exato): soma das parcelas fecha EXATAMENTE fee e share originais', () => {
    const split = calculatePaymentSplit(999, 333); // fee=33, share=966
    let refundedBeforeCents = 0;
    let unreleasedForTripCents = split.driverShareCents; // nada liberado ainda: tudo em driver_pending
    let feeTotal = 0;
    let driverTotal = 0;
    for (let i = 0; i < 3; i += 1) {
      const journal = buildRefundAfterCompletionJournal({
        refundId: `refund-${i}`,
        paymentId: PAYMENT_ID,
        provider: PROVIDER,
        environment: ENVIRONMENT,
        driverId: DRIVER_ID,
        amountCents: 999,
        commissionBp: 333,
        refundedBeforeCents,
        refundAmountCents: 333,
        unreleasedForTripCents,
      });
      assert.equal(sum(journal.lines), 0, `parcela ${i}`);
      assert.equal(journal.driverAvailableReversedCents, 0, `parcela ${i}: nada liberado ainda, tudo sai do pending`);
      feeTotal += journal.platformFeeReversedCents;
      driverTotal += journal.driverPendingReversedCents + journal.driverAvailableReversedCents;
      refundedBeforeCents += 333;
      unreleasedForTripCents -= journal.driverPendingReversedCents;
    }
    assert.equal(feeTotal, split.platformFeeCents);
    assert.equal(driverTotal, split.driverShareCents);
  });

  test('ganho já liberado: a parte do motorista sai de driver_available (y), não de driver_pending (x)', () => {
    const split = calculatePaymentSplit(1_000, 1_000); // fee=100, share=900
    const journal = buildRefundAfterCompletionJournal({
      refundId: 'refund-liberado',
      paymentId: PAYMENT_ID,
      provider: PROVIDER,
      environment: ENVIRONMENT,
      driverId: DRIVER_ID,
      amountCents: 1_000,
      commissionBp: 1_000,
      refundedBeforeCents: 0,
      refundAmountCents: 1_000,
      unreleasedForTripCents: 0, // já liberado por inteiro
    });
    assert.equal(sum(journal.lines), 0);
    assert.equal(journal.platformFeeReversedCents, split.platformFeeCents);
    assert.equal(journal.driverPendingReversedCents, 0);
    assert.equal(journal.driverAvailableReversedCents, split.driverShareCents);
  });

  test('recusa estorno que excede o pagamento', () => {
    assert.throws(
      () =>
        buildRefundAfterCompletionJournal({
          refundId: 'r',
          paymentId: PAYMENT_ID,
          provider: PROVIDER,
          environment: ENVIRONMENT,
          driverId: DRIVER_ID,
          amountCents: 1_000,
          commissionBp: 1_000,
          refundedBeforeCents: 900,
          refundAmountCents: 200,
          unreleasedForTripCents: 900,
        }),
      RangeError,
    );
  });
});

describe('earning_released — driver_pending[D] +N\' · driver_available[D] −N\'', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildEarningReleasedJournal({ tripId: TRIP_ID, driverId: DRIVER_ID, netCents: 900 });
    assert.equal(journal.idempotencyKey, `earning:${TRIP_ID}:released`);
    assert.equal(sum(journal.lines), 0);
  });
});

describe('withdrawal_requested — driver_available[D] +W · driver_withdrawing[D] −W', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildWithdrawalRequestedJournal({ withdrawalId: 'wd-1', driverId: DRIVER_ID, amountCents: 5_000 });
    assert.equal(journal.idempotencyKey, 'withdrawal:wd-1:requested');
    assert.equal(sum(journal.lines), 0);
  });
});

describe('withdrawal_paid — driver_withdrawing[D] +W · gateway_clearing −(W−f) · platform_revenue −f', () => {
  test('com tarifa: 3 linhas, soma zero', () => {
    const journal = buildWithdrawalPaidJournal({ withdrawalId: 'wd-1', driverId: DRIVER_ID, provider: PROVIDER, environment: ENVIRONMENT, amountCents: 5_000, feeCents: 100 });
    assert.equal(journal.lines.length, 3);
    assert.equal(sum(journal.lines), 0);
  });

  test('sem tarifa (f=0): platform_revenue some, só 2 linhas', () => {
    const journal = buildWithdrawalPaidJournal({ withdrawalId: 'wd-1', driverId: DRIVER_ID, provider: PROVIDER, environment: ENVIRONMENT, amountCents: 5_000, feeCents: 0 });
    assert.equal(journal.lines.length, 2);
    assert.equal(sum(journal.lines), 0);
  });

  test('recusa feeCents >= amountCents', () => {
    assert.throws(() => buildWithdrawalPaidJournal({ withdrawalId: 'wd-1', driverId: DRIVER_ID, provider: PROVIDER, environment: ENVIRONMENT, amountCents: 1_000, feeCents: 1_000 }), RangeError);
  });
});

describe('withdrawal_failed — driver_withdrawing[D] +W · driver_available[D] −W', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildWithdrawalFailedJournal({ withdrawalId: 'wd-1', driverId: DRIVER_ID, amountCents: 5_000 });
    assert.equal(journal.idempotencyKey, 'withdrawal:wd-1:failed');
    assert.equal(sum(journal.lines), 0);
  });
});

describe('payout_fee — gateway_fee_expense +C · gateway_clearing −C', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildPayoutFeeJournal({ withdrawalId: 'wd-1', provider: PROVIDER, environment: ENVIRONMENT, costCents: 35 });
    assert.equal(journal.idempotencyKey, 'withdrawal:wd-1:payout_fee');
    assert.equal(sum(journal.lines), 0);
  });
});

describe('settlement — platform_cash +V · gateway_clearing −V', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildSettlementJournal({ provider: PROVIDER, environment: ENVIRONMENT, settlementLineRef: 'linha-1', amountCents: 10_000 });
    assert.equal(journal.idempotencyKey, `settlement:${PROVIDER}:linha-1`);
    assert.equal(sum(journal.lines), 0);
  });
});

describe('adjustment — qualquer par de contas; reason e createdByAdmin obrigatórios', () => {
  test('soma zero, chave pelo fato', () => {
    const journal = buildAdjustmentJournal({
      adjustmentId: 'adj-1',
      reason: 'correção de erro operacional',
      createdByAdmin: 'admin-1',
      lines: [
        { account: 'platform_cash', amountCents: 500 },
        { account: 'platform_revenue', amountCents: -500 },
      ],
    });
    assert.equal(journal.idempotencyKey, 'adjustment:adj-1');
    assert.equal(sum(journal.lines), 0);
  });

  test('recusa sem reason ou sem createdByAdmin', () => {
    const lines = [
      { account: 'platform_cash' as const, amountCents: 500 },
      { account: 'platform_revenue' as const, amountCents: -500 },
    ];
    assert.throws(() => buildAdjustmentJournal({ adjustmentId: 'a', reason: '', createdByAdmin: 'admin-1', lines }), RangeError);
    assert.throws(() => buildAdjustmentJournal({ adjustmentId: 'a', reason: 'motivo', createdByAdmin: '', lines }), RangeError);
  });
});
