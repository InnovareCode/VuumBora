import { forwardRef, type ChangeEvent } from 'react';
import { controlClass } from '../email/SettingField';

/** Teto alto o bastante para nunca travar um valor real, baixo o bastante para pegar erro de digitação
 * (um zero de mais) antes de publicar — R$ 999.999,99. */
const MAX_CENTS = 99_999_999;

/** `534` (dígitos) → `"R$ 5,34"` — a máscara de "tarja de centavos" (cada dígito entra pela direita),
 * igual a maioria dos apps de banco: nunca ambígua, nunca ponto flutuante. */
export function formatCentsBRL(cents: number): string {
  const safe = Math.max(0, Math.round(cents));
  const reais = Math.floor(safe / 100);
  const centavos = String(safe % 100).padStart(2, '0');
  return `R$ ${reais.toLocaleString('pt-BR')},${centavos}`;
}

export const CurrencyCentsField = forwardRef<
  HTMLInputElement,
  {
    readonly id: string;
    readonly label: string;
    readonly hint?: string | undefined;
    readonly valueCents: number;
    readonly onChange: (cents: number) => void;
    readonly disabled?: boolean | undefined;
    readonly invalid?: boolean | undefined;
    readonly describedBy?: string | undefined;
    /** Teto específico do campo (ex.: taxa de cancelamento, migração 0044: R$ 100,00). Padrão: sem teto de negócio. */
    readonly maxCents?: number | undefined;
  }
>(function CurrencyCentsField({ id, label, hint, valueCents, onChange, disabled, invalid, describedBy, maxCents = MAX_CENTS }, ref) {
  const hintId = hint ? `${id}-hint` : undefined;

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const digits = event.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    onChange(digits === '' ? 0 : Math.min(Number(digits), maxCents));
  }

  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
        {label}
      </label>
      <input
        id={id}
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        value={formatCentsBRL(valueCents)}
        onChange={handleChange}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={[describedBy, hintId].filter(Boolean).join(' ') || undefined}
        className={controlClass}
      />
      {hint && (
        <p id={hintId} className="text-caption text-text-muted">
          {hint}
        </p>
      )}
    </div>
  );
});
