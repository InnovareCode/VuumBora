import { formatBp } from './CommissionBpField';
import { formatCentsBRL } from '../fare/CurrencyCentsField';
import { formatDateTime } from '../../lib/format';
import type { PlatformFeeVersion } from '../../api';

/**
 * Histórico de versões (F4) — mais recente primeiro, a VIGENTE marcada. Nunca mostra um botão de
 * editar: versão publicada é imutável; o jeito de corrigir é publicar a próxima.
 */
export function PlatformFeeVersionHistory({ versions, categoryNames }: { readonly versions: readonly PlatformFeeVersion[]; readonly categoryNames: Readonly<Record<string, string>> }) {
  return (
    <ul className="space-y-3">
      {versions.map((version, index) => {
        const current = index === 0 && version.validTo === undefined;
        return (
          <li key={version.feeVersionId} className="rounded-xxl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-text">Publicada em {formatDateTime(version.validFrom)}</p>
                {current && (
                  <span className="inline-flex items-center rounded-pill bg-success/10 px-2.5 py-0.5 text-caption font-bold text-success">Vigente</span>
                )}
              </div>
              {!current && version.validTo && <p className="text-caption text-text-secondary">Vigente até {formatDateTime(version.validTo)}</p>}
            </div>
            {version.note && <p className="mt-1 text-small text-text-secondary">{version.note}</p>}

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {version.rates.map((rates) => (
                <dl key={rates.categorySlug} className="rounded-xl border border-border bg-elevated p-3 text-small">
                  <dt className="font-bold text-text">{categoryNames[rates.categorySlug] ?? rates.categorySlug}</dt>
                  <dd className="mt-1 grid grid-cols-2 gap-1 text-text-secondary">
                    <span>Comissão: {formatBp(rates.commissionBp)}</span>
                    <span>Cancelamento: {formatCentsBRL(rates.cancellationFeeCents)}</span>
                  </dd>
                </dl>
              ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
