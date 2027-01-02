/**
 * Carteira — `docs/contrato-pagamento.md` §5.3/§5.4 (situações), §7.1/§7.3 (`release_at`, fuso de
 * Natal fixo UTC−3) e §6.5 (números da tela).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  canReleaseEarning,
  canTransitionWithdrawal,
  computeReleaseAt,
  computeWalletTotals,
  DRIVER_EARNING_TRANSITIONS,
  isWithdrawalTerminal,
  transitionWithdrawal,
  WITHDRAWAL_TRANSITIONS,
} from '../src/wallet-lifecycle';
import type { WithdrawalStatus } from '../src/wallet-lifecycle';

describe('driver_earnings.status — §5.3', () => {
  test('pending_release -> released; released é terminal', () => {
    assert.deepEqual(DRIVER_EARNING_TRANSITIONS.pending_release, ['released']);
    assert.deepEqual(DRIVER_EARNING_TRANSITIONS.released, []);
    assert.equal(canReleaseEarning('pending_release'), true);
    assert.equal(canReleaseEarning('released'), false);
  });
});

const WITHDRAWAL_STATUSES: readonly WithdrawalStatus[] = ['requested', 'processing', 'unknown', 'paid', 'failed'];

describe('driver_withdrawals.status — §5.4', () => {
  test('cada transição listada é aceita', () => {
    for (const from of WITHDRAWAL_STATUSES) {
      for (const to of WITHDRAWAL_TRANSITIONS[from]) {
        assert.equal(canTransitionWithdrawal(from, to), true, `${from} -> ${to}`);
        assert.deepEqual(transitionWithdrawal(from, to), { ok: true, state: to });
      }
    }
  });

  test('toda combinação fora da tabela é recusada', () => {
    for (const from of WITHDRAWAL_STATUSES) {
      for (const to of WITHDRAWAL_STATUSES) {
        if (WITHDRAWAL_TRANSITIONS[from].includes(to)) continue;
        assert.equal(canTransitionWithdrawal(from, to), false, `${from} -> ${to}`);
        assert.equal(transitionWithdrawal(from, to).ok, false);
      }
    }
  });

  test('requested pode falhar direto (chave inválida, provedor fora), sem passar por processing', () => {
    assert.ok(WITHDRAWAL_TRANSITIONS.requested.includes('failed'));
  });

  test('terminais: paid e failed', () => {
    for (const status of WITHDRAWAL_STATUSES) assert.equal(isWithdrawalTerminal(status), status === 'paid' || status === 'failed', status);
  });
});

const MS = { hour: 3_600_000, day: 86_400_000 };

describe('computeReleaseAt — §7.1/§7.3 (fuso de Natal, UTC−3 fixo)', () => {
  test('weekly: concluída numa terça, libera na PRÓXIMA segunda às 06:00 (Natal)', () => {
    // Terça 2027-01-05 10:00 em Natal = 2027-01-05T13:00:00Z.
    const completedAtMs = Date.parse('2027-01-05T13:00:00.000Z');
    const releaseAtMs = computeReleaseAt(completedAtMs, { kind: 'weekly', releaseWeekday: 1, releaseHour: 6 });
    // Segunda seguinte, 2027-01-11, 06:00 Natal = 09:00Z.
    assert.equal(releaseAtMs, Date.parse('2027-01-11T09:00:00.000Z'));
  });

  test('weekly: o corte é domingo 23:59:59 (Natal); qualquer hora da segunda fica para a semana seguinte', () => {
    const rule = { kind: 'weekly', releaseWeekday: 1, releaseHour: 6 } as const;
    const estaSegunda = Date.parse('2027-01-11T06:00:00-03:00');
    const proximaSegunda = Date.parse('2027-01-18T06:00:00-03:00');
    assert.equal(computeReleaseAt(Date.parse('2027-01-10T23:59:59.999-03:00'), rule), estaSegunda);
    for (const hora of ['00:00:00', '05:00:00', '06:00:00', '07:00:00']) {
      assert.equal(computeReleaseAt(Date.parse(`2027-01-11T${hora}-03:00`), rule), proximaSegunda, hora);
    }
  });

  test('after_hours: soma a duração em cima do instante, sem depender do fuso', () => {
    const completedAtMs = Date.parse('2027-01-05T13:00:00.000Z');
    const releaseAtMs = computeReleaseAt(completedAtMs, { kind: 'after_hours', releaseAfterHours: 48 });
    assert.equal(releaseAtMs, completedAtMs + 48 * MS.hour);
  });

  test('end_of_day: libera às 23:59 do MESMO dia (Natal), quando a conclusão é mais cedo', () => {
    const completedAtMs = Date.parse('2027-01-05T14:00:00.000Z'); // 11:00 Natal
    const releaseAtMs = computeReleaseAt(completedAtMs, { kind: 'end_of_day', releaseHour: 23 });
    assert.equal(releaseAtMs, Date.parse('2027-01-06T02:59:00.000Z')); // 23:59 Natal = 02:59Z do dia seguinte
  });

  test('end_of_day: conclusão depois das 23:59 local (raríssimo) pula pro dia seguinte, nunca libera no passado', () => {
    const completedAtMs = Date.parse('2027-01-06T02:59:30.000Z'); // 23:59:30 Natal do dia 05
    const releaseAtMs = computeReleaseAt(completedAtMs, { kind: 'end_of_day', releaseHour: 23 });
    assert.ok(releaseAtMs > completedAtMs);
    assert.equal(releaseAtMs, Date.parse('2027-01-07T02:59:00.000Z'));
  });

  test('end_of_day: concluída EXATAMENTE em 23:59:00.000 Natal pula pro dia seguinte (estritamente depois)', () => {
    const completedAtMs = Date.parse('2027-01-06T02:59:00.000Z'); // 23:59:00.000 Natal do dia 05, exato
    const releaseAtMs = computeReleaseAt(completedAtMs, { kind: 'end_of_day', releaseHour: 23 });
    assert.equal(releaseAtMs, Date.parse('2027-01-07T02:59:00.000Z'));
  });

  test('recusa releaseHour fora de 0-23 e releaseAfterHours <= 0', () => {
    assert.throws(() => computeReleaseAt(Date.now(), { kind: 'end_of_day', releaseHour: 24 }), RangeError);
    assert.throws(() => computeReleaseAt(Date.now(), { kind: 'weekly', releaseWeekday: 1, releaseHour: -1 }), RangeError);
    assert.throws(() => computeReleaseAt(Date.now(), { kind: 'after_hours', releaseAfterHours: 0 }), RangeError);
  });
});

describe('computeWalletTotals — §6.5', () => {
  test('inverte o sinal das somas cruas do livro-caixa', () => {
    const totals = computeWalletTotals({ driverPendingCents: -900, driverAvailableCents: 500, driverWithdrawingCents: -200 });
    assert.deepEqual(totals, { toReleaseCents: 900, availableCents: -500, withdrawingCents: 200 });
  });

  test('disponível negativo é saldo devedor (não é clampado em zero)', () => {
    const totals = computeWalletTotals({ driverPendingCents: 0, driverAvailableCents: 300, driverWithdrawingCents: 0 });
    assert.equal(totals.availableCents, -300);
  });
});
