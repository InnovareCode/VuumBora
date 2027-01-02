/**
 * Carteira do motorista — `docs/contrato-pagamento.md` §5.3/§5.4 (situações), §7.1/§7.3
 * (liberação por nível) e §6.5 (números da tela, derivados do livro-caixa).
 */

// --- 5.3 Ganho por corrida (driver_earnings.status) ---

export type DriverEarningStatus = 'pending_release' | 'released';

export const DRIVER_EARNING_TRANSITIONS: Readonly<Record<DriverEarningStatus, readonly DriverEarningStatus[]>> = {
  pending_release: ['released'],
  released: [],
};

export function canReleaseEarning(status: DriverEarningStatus): boolean {
  return DRIVER_EARNING_TRANSITIONS[status].includes('released');
}

// --- 5.4 Saque (driver_withdrawals.status) ---

export type WithdrawalStatus = 'requested' | 'processing' | 'unknown' | 'paid' | 'failed';

export type WithdrawalTransitionResult =
  | { readonly ok: true; readonly state: WithdrawalStatus }
  | { readonly ok: false; readonly from: WithdrawalStatus; readonly to: WithdrawalStatus; readonly reason: string };

export const WITHDRAWAL_TRANSITIONS: Readonly<Record<WithdrawalStatus, readonly WithdrawalStatus[]>> = {
  requested: ['processing', 'failed'],
  processing: ['paid', 'failed', 'unknown'],
  unknown: ['paid', 'failed'],
  paid: [],
  failed: [],
};

const WITHDRAWAL_TERMINAL: ReadonlySet<WithdrawalStatus> = new Set(['paid', 'failed']);

export function canTransitionWithdrawal(from: WithdrawalStatus, to: WithdrawalStatus): boolean {
  return WITHDRAWAL_TRANSITIONS[from].includes(to);
}

export function transitionWithdrawal(from: WithdrawalStatus, to: WithdrawalStatus): WithdrawalTransitionResult {
  if (!canTransitionWithdrawal(from, to)) return { ok: false, from, to, reason: `Transição de saque inválida: "${from}" → "${to}".` };
  return { ok: true, state: to };
}

export function isWithdrawalTerminal(status: WithdrawalStatus): boolean {
  return WITHDRAWAL_TERMINAL.has(status);
}

// --- 7.1/7.3 release_at, fuso de Natal (UTC−3 fixo, sem horário de verão) ---

const NATAL_OFFSET_MS = 3 * 60 * 60 * 1000; // UTC = local + 3h
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const toNatalLocalMs = (utcMs: number): number => utcMs - NATAL_OFFSET_MS;
const toUtcMs = (localMs: number): number => localMs + NATAL_OFFSET_MS;

export interface WeeklyReleaseRule {
  readonly kind: 'weekly';
  /** 0=domingo..6=sábado (`Date#getUTCDay`). Libera sempre no minuto 0. */
  readonly releaseWeekday: number;
  readonly releaseHour: number;
}
export interface AfterHoursReleaseRule {
  readonly kind: 'after_hours';
  readonly releaseAfterHours: number;
}
export interface EndOfDayReleaseRule {
  readonly kind: 'end_of_day';
  /** Libera sempre no minuto 59 (ex.: 23 -> 23:59). */
  readonly releaseHour: number;
}
export type ReleaseRule = WeeklyReleaseRule | AfterHoursReleaseRule | EndOfDayReleaseRule;

function assertHour(hour: number): void {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new RangeError(`releaseHour precisa ser 0-23 (recebido: ${hour})`);
}

/** O corte é a virada para o dia da liberação: corrida feita no próprio dia, mesmo antes da hora, fica para a semana seguinte (§7.1). */
function computeWeeklyReleaseAt(completedAtMs: number, rule: WeeklyReleaseRule): number {
  if (!Number.isInteger(rule.releaseWeekday) || rule.releaseWeekday < 0 || rule.releaseWeekday > 6) {
    throw new RangeError(`releaseWeekday precisa ser 0-6 (recebido: ${rule.releaseWeekday})`);
  }
  assertHour(rule.releaseHour);
  const localMs = toNatalLocalMs(completedAtMs);
  const local = new Date(localMs);
  const daysUntil = (rule.releaseWeekday - local.getUTCDay() + 7) % 7 || 7;
  return toUtcMs(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + daysUntil, rule.releaseHour, 0, 0, 0));
}

/** `completedAtMs + releaseAfterHours` — duração pura, sem fuso (§7.1: "a cada 2 dias" = 48h). */
function computeAfterHoursReleaseAt(completedAtMs: number, rule: AfterHoursReleaseRule): number {
  if (!Number.isFinite(rule.releaseAfterHours) || rule.releaseAfterHours <= 0) {
    throw new RangeError(`releaseAfterHours precisa ser positivo (recebido: ${rule.releaseAfterHours})`);
  }
  return completedAtMs + rule.releaseAfterHours * HOUR_MS;
}

/** `hour:59` do dia da conclusão (Natal), ou do dia seguinte se a conclusão já passou desse instante. */
function computeEndOfDayReleaseAt(completedAtMs: number, rule: EndOfDayReleaseRule): number {
  assertHour(rule.releaseHour);
  const localMs = toNatalLocalMs(completedAtMs);
  const local = new Date(localMs);
  let candidateLocalMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), rule.releaseHour, 59, 0, 0);
  if (candidateLocalMs <= localMs) candidateLocalMs += DAY_MS;
  return toUtcMs(candidateLocalMs);
}

/** `driver_earnings.release_at`, gravado na conclusão (§7.2: não se move depois, mesmo se o nível mudar). */
export function computeReleaseAt(completedAtMs: number, rule: ReleaseRule): number {
  if (!Number.isFinite(completedAtMs)) throw new RangeError(`completedAtMs precisa ser finito (recebido: ${completedAtMs})`);
  switch (rule.kind) {
    case 'weekly':
      return computeWeeklyReleaseAt(completedAtMs, rule);
    case 'after_hours':
      return computeAfterHoursReleaseAt(completedAtMs, rule);
    case 'end_of_day':
      return computeEndOfDayReleaseAt(completedAtMs, rule);
  }
}

// --- 6.5 Números da carteira (derivados; "Sacado" é SUM de driver_withdrawals.status='paid', fora daqui) ---

export interface WalletLedgerSums {
  /** Σ `driver_pending[D]` crua do livro-caixa (tipicamente negativa). */
  readonly driverPendingCents: number;
  readonly driverAvailableCents: number;
  readonly driverWithdrawingCents: number;
}

export interface WalletTotals {
  readonly toReleaseCents: number;
  /** Negativo = saldo devedor (§6.4). */
  readonly availableCents: number;
  readonly withdrawingCents: number;
}

export function computeWalletTotals(sums: WalletLedgerSums): WalletTotals {
  return {
    toReleaseCents: -sums.driverPendingCents,
    availableCents: -sums.driverAvailableCents,
    withdrawingCents: -sums.driverWithdrawingCents,
  };
}
