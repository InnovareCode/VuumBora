import { CurrencyCentsField } from './CurrencyCentsField';
import type { CategoryFareRates } from '../../api';

/**
 * Os quatro componentes de UMA categoria (decisão 7: bandeirada, por km, por minuto, corrida mínima).
 * Sem rótulo de "incluir esta categoria" — as duas categorias do lançamento (VuumBora e Conforto) vão
 * JUNTAS em toda publicação (correção do dono: mesmos valores nas duas, editáveis independentemente).
 */
export function CategoryRatesCard({
  idPrefix,
  categoryName,
  rates,
  onChange,
  disabled,
  minimumError,
}: {
  readonly idPrefix: string;
  readonly categoryName: string;
  readonly rates: CategoryFareRates;
  readonly onChange: (next: CategoryFareRates) => void;
  readonly disabled?: boolean | undefined;
  /** Mensagem de validação da corrida mínima (ex.: "Informe a corrida mínima."), já formatada. */
  readonly minimumError?: string | undefined;
}) {
  const minimumId = `${idPrefix}-minimum`;
  const minimumErrorId = minimumError ? `${minimumId}-error` : undefined;

  return (
    <fieldset className="space-y-4 rounded-xl border border-border bg-elevated p-4">
      <legend className="px-1 text-small font-bold text-text">{categoryName}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <CurrencyCentsField
          id={`${idPrefix}-base`}
          label="Bandeirada"
          hint="Cobrada uma vez por corrida."
          valueCents={rates.baseCents}
          onChange={(baseCents) => onChange({ ...rates, baseCents })}
          disabled={disabled}
        />
        <CurrencyCentsField
          id={`${idPrefix}-km`}
          label="Por quilômetro"
          hint="Valor por km rodado."
          valueCents={rates.perKmCents}
          onChange={(perKmCents) => onChange({ ...rates, perKmCents })}
          disabled={disabled}
        />
        <CurrencyCentsField
          id={`${idPrefix}-min`}
          label="Por minuto"
          hint="Valor por minuto de duração."
          valueCents={rates.perMinuteCents}
          onChange={(perMinuteCents) => onChange({ ...rates, perMinuteCents })}
          disabled={disabled}
        />
        <CurrencyCentsField
          id={minimumId}
          label="Corrida mínima"
          hint="Nunca cobra menos que isto, mesmo em trajeto muito curto."
          valueCents={rates.minimumFareCents}
          onChange={(minimumFareCents) => onChange({ ...rates, minimumFareCents })}
          disabled={disabled}
          invalid={!!minimumError}
          describedBy={minimumErrorId}
        />
      </div>
      {minimumError && (
        <p id={minimumErrorId} className="text-caption font-semibold text-danger">
          {minimumError}
        </p>
      )}
    </fieldset>
  );
}
