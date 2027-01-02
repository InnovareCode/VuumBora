/**
 * Livro-caixa em centavos — `docs/contrato-pagamento.md` §6 (revisão 2). Só monta (puro, sem
 * banco); o gatilho `DEFERRABLE` que recusa soma != 0 é da PG1, mas aqui a soma já nasce certa.
 *
 * Princípios (§6.1): partidas dobradas (débito +, crédito −); nada se edita, só se desfaz com
 * lançamento novo; idempotência pela chave do FATO, não do evento.
 */
import type { DriverId, TripId } from './index';
import type { PaymentId } from './payment-lifecycle';
import { calculatePaymentSplit } from './payment-split';
import type { PaymentSplit } from './payment-split';

/** Contas do §6.2. `provider`/`environment` são texto aberto de propósito: o enum real
 * (`ProviderId`/`PaymentEnvironment`) vive em `apps/api/src/payments/vocabulary.ts`, fora do domínio. */
export type LedgerAccount =
  | 'gateway_clearing'
  | 'trip_escrow'
  | 'driver_pending'
  | 'driver_available'
  | 'driver_withdrawing'
  | 'platform_revenue'
  | 'gateway_fee_expense'
  | 'platform_cash'
  | 'adjustments';

/** Campo extra exigido por conta (coluna "Exige" do §6.2). */
const ACCOUNT_REQUIRES: Readonly<Record<LedgerAccount, readonly ('driverId' | 'paymentId' | 'provider' | 'environment')[]>> = {
  gateway_clearing: ['provider', 'environment'],
  trip_escrow: ['paymentId'],
  driver_pending: ['driverId'],
  driver_available: ['driverId'],
  driver_withdrawing: ['driverId'],
  platform_revenue: [],
  gateway_fee_expense: [],
  platform_cash: [],
  adjustments: [],
};

/** Uma linha do lançamento. Sinal positivo é débito, negativo é crédito. Nunca zero. */
export interface LedgerLine {
  readonly account: LedgerAccount;
  readonly amountCents: number;
  readonly driverId?: DriverId;
  readonly paymentId?: PaymentId;
  readonly provider?: string;
  readonly environment?: string;
}

/** O lançamento pronto para `ledger_journals` + `ledger_entries`. */
export interface LedgerJournalDraft {
  readonly idempotencyKey: string;
  readonly lines: readonly LedgerLine[];
}

type LedgerLineExtras = Pick<LedgerLine, 'driverId' | 'paymentId' | 'provider' | 'environment'>;

/** Monta uma linha, ou `null` se o valor é zero (nenhuma linha com valor zero chega ao lançamento). */
export function buildLedgerLine(account: LedgerAccount, amountCents: number, extras: LedgerLineExtras = {}): LedgerLine | null {
  if (amountCents === 0) return null;
  if (!Number.isSafeInteger(amountCents)) {
    throw new RangeError(`amountCents de "${account}" precisa ser um inteiro seguro (recebido: ${amountCents})`);
  }
  const required = ACCOUNT_REQUIRES[account];
  for (const key of ['driverId', 'paymentId', 'provider', 'environment'] as const) {
    const present = extras[key] !== undefined;
    const requiredHere = required.includes(key);
    if (requiredHere && !present) throw new RangeError(`conta "${account}" exige "${key}"`);
    if (!requiredHere && present) throw new RangeError(`conta "${account}" não aceita "${key}"`);
  }
  return { account, amountCents, ...extras };
}

/** Monta o lançamento a partir das linhas (aceita `null`) e CONFERE soma zero. Assembler genérico,
 * reusado por todos os builders abaixo e por futuros `adjustment` avulsos do painel. */
export function assembleLedgerJournal(idempotencyKey: string, lines: readonly (LedgerLine | null)[]): LedgerJournalDraft {
  const nonZero = lines.filter((line): line is LedgerLine => line !== null);
  const sum = nonZero.reduce((total, line) => total + line.amountCents, 0);
  if (sum !== 0) throw new RangeError(`lançamento "${idempotencyKey}" não soma zero (soma = ${sum})`);
  if (nonZero.length < 2) throw new RangeError(`lançamento "${idempotencyKey}" precisa de ao menos 2 linhas (tem ${nonZero.length})`);
  return { idempotencyKey, lines: nonZero };
}

function assertPositiveInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${label} precisa ser um inteiro positivo (recebido: ${value})`);
}

// --- 1. payment_confirmed — gateway_clearing +A · trip_escrow −A ---

export interface PaymentConfirmedFact {
  readonly paymentId: PaymentId;
  readonly provider: string;
  readonly environment: string;
  readonly amountCents: number;
}

export function buildPaymentConfirmedJournal(fact: PaymentConfirmedFact): LedgerJournalDraft {
  assertPositiveInt(fact.amountCents, 'amountCents');
  return assembleLedgerJournal(`payment:${fact.paymentId}:confirmed`, [
    buildLedgerLine('gateway_clearing', fact.amountCents, { provider: fact.provider, environment: fact.environment }),
    buildLedgerLine('trip_escrow', -fact.amountCents, { paymentId: fact.paymentId }),
  ]);
}

// --- 2. gateway_fee — gateway_fee_expense +T · gateway_clearing −T ---

export interface GatewayFeeFact {
  readonly paymentId: PaymentId;
  readonly provider: string;
  readonly environment: string;
  readonly feeCents: number;
}

export function buildGatewayFeeJournal(fact: GatewayFeeFact): LedgerJournalDraft {
  assertPositiveInt(fact.feeCents, 'feeCents');
  return assembleLedgerJournal(`payment:${fact.paymentId}:gateway_fee`, [
    buildLedgerLine('gateway_fee_expense', fact.feeCents),
    buildLedgerLine('gateway_clearing', -fact.feeCents, { provider: fact.provider, environment: fact.environment }),
  ]);
}

// --- 3. trip_completed — trip_escrow +A · platform_revenue −F · driver_pending[D] −N ---

export interface TripCompletedFact {
  readonly tripId: TripId;
  readonly paymentId: PaymentId;
  readonly driverId: DriverId;
  readonly amountCents: number;
  readonly commissionBp: number;
}

export interface TripCompletedResult extends LedgerJournalDraft {
  readonly split: PaymentSplit;
}

export function buildTripCompletedJournal(fact: TripCompletedFact): TripCompletedResult {
  assertPositiveInt(fact.amountCents, 'amountCents');
  const split = calculatePaymentSplit(fact.amountCents, fact.commissionBp);
  const draft = assembleLedgerJournal(`trip:${fact.tripId}:completed`, [
    buildLedgerLine('trip_escrow', fact.amountCents, { paymentId: fact.paymentId }),
    buildLedgerLine('platform_revenue', -split.platformFeeCents),
    buildLedgerLine('driver_pending', -split.driverShareCents, { driverId: fact.driverId }),
  ]);
  return { ...draft, split };
}

// --- 4. refund_before_completion — trip_escrow +R · gateway_clearing −R ---

export interface RefundBeforeCompletionFact {
  readonly refundId: string;
  readonly paymentId: PaymentId;
  readonly provider: string;
  readonly environment: string;
  readonly refundAmountCents: number;
}

export function buildRefundBeforeCompletionJournal(fact: RefundBeforeCompletionFact): LedgerJournalDraft {
  assertPositiveInt(fact.refundAmountCents, 'refundAmountCents');
  return assembleLedgerJournal(`refund:${fact.refundId}:confirmed`, [
    buildLedgerLine('trip_escrow', fact.refundAmountCents, { paymentId: fact.paymentId }),
    buildLedgerLine('gateway_clearing', -fact.refundAmountCents, { provider: fact.provider, environment: fact.environment }),
  ]);
}

// --- 5. refund_after_completion — platform_revenue +Rf · driver_pending[D] +x · driver_available[D] +y · gateway_clearing −R ---

/** `floor(cumulativeCents × commissionBp / 10000)` — mesma proporção do §5.2, aplicada ao total
 * estornado ATÉ aqui. A parcela = diferença entre dois pontos consecutivos dessa função cumulativa
 * (telescopagem): fecha exato na última parcela sem caso especial, porque nela o resto é zero. */
function cumulativeFeeReversed(cumulativeCents: number, commissionBp: number): number {
  return Math.floor((cumulativeCents * commissionBp) / 10_000);
}

export interface RefundAfterCompletionFact {
  readonly refundId: string;
  readonly paymentId: PaymentId;
  readonly provider: string;
  readonly environment: string;
  readonly driverId: DriverId;
  readonly amountCents: number;
  readonly commissionBp: number;
  /** Soma de estornos CONFIRMADOS desta cobrança antes desta parcela (vem do banco, sem estado aqui). */
  readonly refundedBeforeCents: number;
  readonly refundAmountCents: number;
  /** Quanto do líquido desta corrida ainda está em `driver_pending` (não liberado nem já estornado). */
  readonly unreleasedForTripCents: number;
}

export interface RefundAfterCompletionResult extends LedgerJournalDraft {
  /** Rf desta parcela (comissão revertida). */
  readonly platformFeeReversedCents: number;
  /** x: saiu do que ainda estava "a liberar" desta corrida. */
  readonly driverPendingReversedCents: number;
  /** y: saiu do "disponível" (pode deixar saldo negativo = dívida). */
  readonly driverAvailableReversedCents: number;
}

export function buildRefundAfterCompletionJournal(fact: RefundAfterCompletionFact): RefundAfterCompletionResult {
  assertPositiveInt(fact.refundAmountCents, 'refundAmountCents');
  if (!Number.isSafeInteger(fact.refundedBeforeCents) || fact.refundedBeforeCents < 0) {
    throw new RangeError(`refundedBeforeCents precisa ser um inteiro não-negativo (recebido: ${fact.refundedBeforeCents})`);
  }
  if (!Number.isSafeInteger(fact.unreleasedForTripCents) || fact.unreleasedForTripCents < 0) {
    throw new RangeError(`unreleasedForTripCents precisa ser um inteiro não-negativo (recebido: ${fact.unreleasedForTripCents})`);
  }
  const refundedAfterCents = fact.refundedBeforeCents + fact.refundAmountCents;
  if (refundedAfterCents > fact.amountCents) {
    throw new RangeError(`estorno excede o pagamento: ${fact.refundedBeforeCents} + ${fact.refundAmountCents} > ${fact.amountCents}`);
  }

  const feeBefore = cumulativeFeeReversed(fact.refundedBeforeCents, fact.commissionBp);
  const feeAfter = cumulativeFeeReversed(refundedAfterCents, fact.commissionBp);
  const platformFeeReversedCents = feeAfter - feeBefore;
  const driverPortionCents = fact.refundAmountCents - platformFeeReversedCents;
  const driverPendingReversedCents = Math.min(driverPortionCents, fact.unreleasedForTripCents);
  const driverAvailableReversedCents = driverPortionCents - driverPendingReversedCents;

  const draft = assembleLedgerJournal(`refund:${fact.refundId}:confirmed`, [
    buildLedgerLine('platform_revenue', platformFeeReversedCents),
    buildLedgerLine('driver_pending', driverPendingReversedCents, { driverId: fact.driverId }),
    buildLedgerLine('driver_available', driverAvailableReversedCents, { driverId: fact.driverId }),
    buildLedgerLine('gateway_clearing', -fact.refundAmountCents, { provider: fact.provider, environment: fact.environment }),
  ]);
  return { ...draft, platformFeeReversedCents, driverPendingReversedCents, driverAvailableReversedCents };
}

// --- 6. earning_released — driver_pending[D] +N' · driver_available[D] −N' ---

export interface EarningReleasedFact {
  readonly tripId: TripId;
  readonly driverId: DriverId;
  /** N' = líquido da corrida menos o que já foi estornado dela. */
  readonly netCents: number;
}

export function buildEarningReleasedJournal(fact: EarningReleasedFact): LedgerJournalDraft {
  assertPositiveInt(fact.netCents, 'netCents');
  return assembleLedgerJournal(`earning:${fact.tripId}:released`, [
    buildLedgerLine('driver_pending', fact.netCents, { driverId: fact.driverId }),
    buildLedgerLine('driver_available', -fact.netCents, { driverId: fact.driverId }),
  ]);
}

// --- 7. withdrawal_requested — driver_available[D] +W · driver_withdrawing[D] −W ---

export interface WithdrawalRequestedFact {
  readonly withdrawalId: string;
  readonly driverId: DriverId;
  readonly amountCents: number;
}

export function buildWithdrawalRequestedJournal(fact: WithdrawalRequestedFact): LedgerJournalDraft {
  assertPositiveInt(fact.amountCents, 'amountCents');
  return assembleLedgerJournal(`withdrawal:${fact.withdrawalId}:requested`, [
    buildLedgerLine('driver_available', fact.amountCents, { driverId: fact.driverId }),
    buildLedgerLine('driver_withdrawing', -fact.amountCents, { driverId: fact.driverId }),
  ]);
}

// --- 8. withdrawal_paid — driver_withdrawing[D] +W · gateway_clearing −(W−f) · platform_revenue −f ---

export interface WithdrawalPaidFact {
  readonly withdrawalId: string;
  readonly driverId: DriverId;
  readonly provider: string;
  readonly environment: string;
  readonly amountCents: number;
  /** Tarifa de saque cobrada do motorista; 0 se a VuumBora absorver. */
  readonly feeCents: number;
}

export function buildWithdrawalPaidJournal(fact: WithdrawalPaidFact): LedgerJournalDraft {
  assertPositiveInt(fact.amountCents, 'amountCents');
  if (!Number.isSafeInteger(fact.feeCents) || fact.feeCents < 0) throw new RangeError(`feeCents precisa ser um inteiro não-negativo (recebido: ${fact.feeCents})`);
  if (fact.feeCents >= fact.amountCents) throw new RangeError(`feeCents (${fact.feeCents}) precisa ser menor que amountCents (${fact.amountCents})`);
  return assembleLedgerJournal(`withdrawal:${fact.withdrawalId}:paid`, [
    buildLedgerLine('driver_withdrawing', fact.amountCents, { driverId: fact.driverId }),
    buildLedgerLine('gateway_clearing', -(fact.amountCents - fact.feeCents), { provider: fact.provider, environment: fact.environment }),
    buildLedgerLine('platform_revenue', -fact.feeCents),
  ]);
}

// --- 9. withdrawal_failed — driver_withdrawing[D] +W · driver_available[D] −W ---

export interface WithdrawalFailedFact {
  readonly withdrawalId: string;
  readonly driverId: DriverId;
  readonly amountCents: number;
}

export function buildWithdrawalFailedJournal(fact: WithdrawalFailedFact): LedgerJournalDraft {
  assertPositiveInt(fact.amountCents, 'amountCents');
  return assembleLedgerJournal(`withdrawal:${fact.withdrawalId}:failed`, [
    buildLedgerLine('driver_withdrawing', fact.amountCents, { driverId: fact.driverId }),
    buildLedgerLine('driver_available', -fact.amountCents, { driverId: fact.driverId }),
  ]);
}

// --- 10. payout_fee — gateway_fee_expense +C · gateway_clearing −C ---

export interface PayoutFeeFact {
  readonly withdrawalId: string;
  readonly provider: string;
  readonly environment: string;
  readonly costCents: number;
}

export function buildPayoutFeeJournal(fact: PayoutFeeFact): LedgerJournalDraft {
  assertPositiveInt(fact.costCents, 'costCents');
  return assembleLedgerJournal(`withdrawal:${fact.withdrawalId}:payout_fee`, [
    buildLedgerLine('gateway_fee_expense', fact.costCents),
    buildLedgerLine('gateway_clearing', -fact.costCents, { provider: fact.provider, environment: fact.environment }),
  ]);
}

// --- 11. settlement — platform_cash +V · gateway_clearing −V ---

export interface SettlementFact {
  readonly provider: string;
  readonly environment: string;
  readonly settlementLineRef: string;
  readonly amountCents: number;
}

export function buildSettlementJournal(fact: SettlementFact): LedgerJournalDraft {
  assertPositiveInt(fact.amountCents, 'amountCents');
  return assembleLedgerJournal(`settlement:${fact.provider}:${fact.settlementLineRef}`, [
    buildLedgerLine('platform_cash', fact.amountCents),
    buildLedgerLine('gateway_clearing', -fact.amountCents, { provider: fact.provider, environment: fact.environment }),
  ]);
}

// --- 12. adjustment — qualquer par de contas; reason e createdByAdmin obrigatórios ---

export interface AdjustmentLineInput extends LedgerLineExtras {
  readonly account: LedgerAccount;
  readonly amountCents: number;
}

export interface AdjustmentFact {
  readonly adjustmentId: string;
  readonly reason: string;
  readonly createdByAdmin: string;
  readonly lines: readonly AdjustmentLineInput[];
}

export function buildAdjustmentJournal(fact: AdjustmentFact): LedgerJournalDraft {
  if (fact.reason.trim().length === 0) throw new RangeError('ajuste manual exige reason');
  if (fact.createdByAdmin.trim().length === 0) throw new RangeError('ajuste manual exige createdByAdmin');
  return assembleLedgerJournal(
    `adjustment:${fact.adjustmentId}`,
    fact.lines.map((line) => buildLedgerLine(line.account, line.amountCents, line)),
  );
}
