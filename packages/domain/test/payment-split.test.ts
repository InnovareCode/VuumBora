/**
 * `calculatePaymentSplit` — `docs/contrato-pagamento.md` §5.2. Teste de propriedade explícito no
 * critério de aceite: para toda combinação de `amountCents`/`commissionBp`,
 * `platformFeeCents + driverShareCents === amountCents` e nenhum dos dois é negativo.
 *
 * Sem dependência de `fast-check` (não está no monorepo) — varredura com laço, mesmo estilo dos
 * outros testes do pacote. Cobre `commissionBp` 0..5000 POR INTEIRO (a faixa do critério de
 * aceite) cruzado com uma amostra determinística de `amountCents` entre 0 e 1.000.000, incluindo
 * as bordas (0, 1, ímpar, primo, o máximo) — exaustivo nos dois eixos seria ~5 bilhões de casos.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { calculatePaymentSplit } from '../src/payment-split';

const AMOUNT_SAMPLES: readonly number[] = [
  0, 1, 2, 3, 7, 99, 100, 101, 999, 1_000, 1_999, 2_001, 12_345, 99_999, 100_000,
  333_333, 500_000, 654_321, 777_777, 999_999, 1_000_000,
];

describe('calculatePaymentSplit — propriedade do §5.2', () => {
  test('amountCents = platformFeeCents + driverShareCents, sem negativos, para toda combinação amostrada', () => {
    let checked = 0;
    for (const amountCents of AMOUNT_SAMPLES) {
      for (let commissionBp = 0; commissionBp <= 5_000; commissionBp += 1) {
        const split = calculatePaymentSplit(amountCents, commissionBp);
        assert.equal(
          split.platformFeeCents + split.driverShareCents,
          amountCents,
          `amountCents=${amountCents} commissionBp=${commissionBp}`,
        );
        assert.ok(split.platformFeeCents >= 0, `platformFeeCents negativo em amountCents=${amountCents} commissionBp=${commissionBp}`);
        assert.ok(split.driverShareCents >= 0, `driverShareCents negativo em amountCents=${amountCents} commissionBp=${commissionBp}`);
        checked += 1;
      }
    }
    assert.equal(checked, AMOUNT_SAMPLES.length * 5_001);
  });

  test('comissão 0% não cobra nada da plataforma; motorista fica com o valor inteiro', () => {
    const split = calculatePaymentSplit(2_000, 0);
    assert.equal(split.platformFeeCents, 0);
    assert.equal(split.driverShareCents, 2_000);
  });

  test('comissão 100% (10000 bp) fica inteira com a plataforma; motorista recebe zero', () => {
    const split = calculatePaymentSplit(2_000, 10_000);
    assert.equal(split.platformFeeCents, 2_000);
    assert.equal(split.driverShareCents, 0);
  });

  test('arredonda a favor do motorista: floor da comissão, nunca round', () => {
    // 999 centavos a X bp tal que a divisão não seja exata: 999 * 333 / 10000 = 33,2667 -> floor 33.
    const split = calculatePaymentSplit(999, 333);
    assert.equal(split.platformFeeCents, 33); // floor(332.667 -> ... ) confirmado abaixo
    assert.equal(split.platformFeeCents, Math.floor((999 * 333) / 10_000));
    assert.equal(split.driverShareCents, 999 - split.platformFeeCents);
  });

  test('amountCents = 0 é válido e resulta em split zerado', () => {
    const split = calculatePaymentSplit(0, 2_500);
    assert.equal(split.platformFeeCents, 0);
    assert.equal(split.driverShareCents, 0);
  });

  test('recusa amountCents/commissionBp negativo, fracionário ou fora do intervalo seguro', () => {
    assert.throws(() => calculatePaymentSplit(-1, 0), RangeError);
    assert.throws(() => calculatePaymentSplit(100, -1), RangeError);
    assert.throws(() => calculatePaymentSplit(1.5, 0), RangeError);
    assert.throws(() => calculatePaymentSplit(100, 1.5), RangeError);
    assert.throws(() => calculatePaymentSplit(100, 10_001), RangeError, 'acima de 10000 bp (100%) é inválido');
  });

  // Prova que a trava é de VERDADE (desligando-a mentalmente não basta): se alguém trocar o
  // `Math.floor` por `Math.round` no código, este caso muda de resultado — é o canário do arredondamento.
  test('canário do arredondamento: floor(999*333/10000)=33 é diferente de round (=33 também aqui — usar caso que DIFERENCIA)', () => {
    // 1*5000/10000 = 0.5 -> floor = 0, round = 1 (ou 0, dependendo do desempate). Usamos um caso que
    // distingue floor de round de forma inequívoca: 3 centavos a 5000 bp = 1.5 -> floor=1, round=2.
    const split = calculatePaymentSplit(3, 5_000);
    assert.equal(split.platformFeeCents, 1, 'floor(1.5) deveria ser 1, não 2 (round) nem 1.5 (sem arredondar)');
  });
});
