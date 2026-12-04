import { forwardRef, type ChangeEvent } from 'react';
import { controlClass } from '../email/SettingField';
import { COMMISSION_BP_MAX } from '../../api/platformFeeTypes';

/** `2000` (pontos-base) → `"20,00%"` — mesma máscara de "tarja" da `CurrencyCentsField` (cada dígito
 * entra pela direita), só que o dígito final é milésimo de ponto percentual em vez de centavo. */
export function formatBp(bp: number): string {
  const safe = Math.max(0, Math.round(bp));
  const whole = Math.floor(safe / 100);
  const fraction = String(safe % 100).padStart(2, '0');
  return `${whole.toLocaleString('pt-BR')},${fraction}%`;
}

export const CommissionBpField = forwardRef<
  HTMLInputElement,
  {
    readonly id: string;
    readonly label: string;
    readonly hint?: string | undefined;
    readonly valueBp: number;
    readonly onChange: (bp: number) => void;
    readonly disabled?: boolean | undefined;
    readonly invalid?: boolean | undefined;
    readonly describedBy?: string | undefined;
    /** Teto do campo — CHECK do banco (migração 0044): 5000 (50%), trava erro de digitação. */
    readonly maxBp?: number | undefined;
  }
>(function CommissionBpField({ id, label, hint, valueBp, onChange, disabled, invalid, describedBy, maxBp = COMMISSION_BP_MAX }, ref) {
  const hintId = hint ? `${id}-hint` : undefined;

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const digits = event.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    onChange(digits === '' ? 0 : Math.min(Number(digits), maxBp));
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
        value={formatBp(valueBp)}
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
