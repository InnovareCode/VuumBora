import { useId, type ReactNode } from 'react';
import { controlClass } from '../email/SettingField';
import { cn } from '../../lib/cn';

/**
 * Campo numérico de configuração: rótulo, controle, dica (faixa aceita) e erro — peça pequena e
 * reutilizável para as muitas colunas de `dispatch_settings` (G5). Reusa `controlClass` de
 * `email/SettingField.tsx` em vez de duplicar o desenho do `<input>`.
 */
export function NumberField({
  label,
  hint,
  error,
  value,
  onChange,
  min,
  max,
  step = 1,
  className,
  inputRef,
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly min: number;
  readonly max: number;
  readonly step?: number | undefined;
  readonly className?: string;
  readonly inputRef?: (el: HTMLInputElement | null) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <label htmlFor={id} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={controlClass}
      />
      {error && (
        <p id={errorId} className="text-caption font-semibold text-danger">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="text-caption text-text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
