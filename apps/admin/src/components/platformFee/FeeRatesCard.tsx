import { CommissionBpField } from './CommissionBpField';
import { CurrencyCentsField } from '../fare/CurrencyCentsField';
import { CANCELLATION_FEE_CENTS_MAX, type PlatformFeeRates } from '../../api/platformFeeTypes';

/**
 * Os DOIS componentes de UMA categoria (F4): comissão (pontos-base, exibida em %) e taxa de
 * cancelamento (centavos, exibida em R$). Diferente da tarifa, nenhum valor inicial — a tela nasce
 * vazia porque o dono ainda não decidiu os cortes da faixa 20-25% nem a taxa de cancelamento.
 */
export function FeeRatesCard({
  idPrefix,
  categoryName,
  rates,
  onChange,
  disabled,
}: {
  readonly idPrefix: string;
  readonly categoryName: string;
  readonly rates: PlatformFeeRates;
  readonly onChange: (next: PlatformFeeRates) => void;
  readonly disabled?: boolean | undefined;
}) {
  return (
    <fieldset className="space-y-4 rounded-xl border border-border bg-elevated p-4">
      <legend className="px-1 text-small font-bold text-text">{categoryName}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <CommissionBpField
          id={`${idPrefix}-commission`}
          label="Comissão"
          hint="Percentual retido pela plataforma sobre o preço da corrida."
          valueBp={rates.commissionBp}
          onChange={(commissionBp) => onChange({ ...rates, commissionBp })}
          disabled={disabled}
        />
        <CurrencyCentsField
          id={`${idPrefix}-cancellation`}
          label="Taxa de cancelamento"
          hint="Valor em reais, por categoria. Quando e de quem cobrar ainda depende da decisão 15 (ver aviso acima)."
          valueCents={rates.cancellationFeeCents}
          onChange={(cancellationFeeCents) => onChange({ ...rates, cancellationFeeCents })}
          disabled={disabled}
          maxCents={CANCELLATION_FEE_CENTS_MAX}
        />
      </div>
    </fieldset>
  );
}
