/**
 * Split do pagamento entre plataforma e motorista — `docs/contrato-pagamento.md` §5.2.
 *
 * Calculado UMA vez, quando a cobrança nasce (`payment_create`), e gravado no pagamento: não é
 * recalculado depois, mesmo que a versão da comissão mude (a versão fica carimbada em
 * `trips.platform_fee_version_id`, junto com a cotação).
 *
 * `commissionBp` é pontos-base (1/10000): `250` = 2,5%. Repositório público — nenhum percentual
 * real de comissão aparece aqui nem em teste (regra 4 do contrato); o limite superior de `10000`
 * (100%) é só a borda estrutural do tipo, não um valor de negócio.
 */

const BASIS_POINTS_DENOMINATOR = 10_000;
/** Borda estrutural (100%), não uma faixa de comissão real — a faixa real vive em `platform_fee_rates` (Cronos). */
const MAX_COMMISSION_BP = BASIS_POINTS_DENOMINATOR;

function assertNonNegativeSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} precisa ser um inteiro não-negativo (recebido: ${value})`);
  }
}

/** Resultado do split — tudo em centavos inteiros. */
export interface PaymentSplit {
  readonly amountCents: number;
  readonly commissionBp: number;
  /** `floor(amountCents × commissionBp / 10000)` — arredonda a favor do motorista. */
  readonly platformFeeCents: number;
  /** `amountCents − platformFeeCents` — NUNCA um segundo arredondamento independente. */
  readonly driverShareCents: number;
}

/**
 * Calcula o split de um pagamento. Arredonda só a comissão (para baixo, a favor do motorista); o
 * repasse do motorista é sempre o resto, o que garante `platformFeeCents + driverShareCents ===
 * amountCents` por construção — é a propriedade que `test/payment-split.test.ts` varre.
 *
 * Lança (não clampa em silêncio) para entrada inválida: `amountCents`/`commissionBp` negativos,
 * não inteiros, ou `commissionBp` acima de 10000 (100%) são sempre bug de quem chama.
 */
export function calculatePaymentSplit(amountCents: number, commissionBp: number): PaymentSplit {
  assertNonNegativeSafeInteger(amountCents, 'amountCents');
  assertNonNegativeSafeInteger(commissionBp, 'commissionBp');
  if (commissionBp > MAX_COMMISSION_BP) {
    throw new RangeError(`commissionBp precisa ser no máximo ${MAX_COMMISSION_BP} (recebido: ${commissionBp})`);
  }

  const scaled = amountCents * commissionBp;
  if (!Number.isSafeInteger(scaled)) {
    throw new RangeError(`amountCents × commissionBp fora do intervalo representável com segurança (${amountCents} × ${commissionBp})`);
  }

  const platformFeeCents = Math.floor(scaled / BASIS_POINTS_DENOMINATOR);
  const driverShareCents = amountCents - platformFeeCents;
  return { amountCents, commissionBp, platformFeeCents, driverShareCents };
}
