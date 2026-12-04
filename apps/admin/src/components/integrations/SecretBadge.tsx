import type { SecretState } from '../../api';
import { cn } from '../../lib/cn';

/**
 * Selo do estado de um campo secreto (token do Mapbox, chave do bucket) — nunca o valor, só
 * `definido`/`ausente`/`ilegível` (contrato). Mesmo desenho do `SourceBadge` de `email/SettingField.tsx`,
 * vocabulário diferente porque o estado é outro (não há "variável de ambiente" aqui).
 */
const SECRET_LABEL: Record<SecretState, string> = {
  set: 'Definido',
  missing: 'Ausente',
  unreadable: 'Ilegível',
};

const SECRET_CLASS: Record<SecretState, string> = {
  set: 'bg-success/15 text-success',
  missing: 'bg-elevated text-text-secondary',
  unreadable: 'bg-danger/15 text-danger',
};

export function SecretBadge({ state }: { readonly state: SecretState }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-pill px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide', SECRET_CLASS[state])}>
      <span className="sr-only">Estado do segredo: </span>
      {SECRET_LABEL[state]}
    </span>
  );
}
