import { formatCentsBRL } from './CurrencyCentsField';
import { formatDateTime } from '../../lib/format';
import type { FareTableVersion } from '../../api';

/**
 * Histórico de versões (G5) — mais recente primeiro, a VIGENTE marcada. Nunca mostra um botão de
 * editar: versão publicada é imutável (N8); o jeito de corrigir é publicar a próxima.
 */
export function FareVersionHistory({ versions, categoryNames }: { readonly versions: readonly FareTableVersion[]; readonly categoryNames: Readonly<Record<string, string>> }) {
  return (
    <ul className="space-y-3">
      {versions.map((version, index) => {
        const current = index === 0 && version.validTo === undefined;
        return (
          <li key={version.fareVersionId} className="rounded-xxl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-text">Publicada em {formatDateTime(version.validFrom)}</p>
                {current && (
                  <span className="inline-flex items-center rounded-pill bg-success/10 px-2.5 py-0.5 text-caption font-bold text-success">Vigente</span>
                )}
                {version.isTest && (
                  <span className="inline-flex items-center rounded-pill bg-warning/15 px-2.5 py-0.5 text-caption font-bold text-warning">Tarifa de teste — não cota em produção</span>
                )}
              </div>
              {!current && version.validTo && <p className="text-caption text-text-secondary">Vigente até {formatDateTime(version.validTo)}</p>}
            </div>
            {version.note && <p className="mt-1 text-small text-text-secondary">{version.note}</p>}

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {version.categories.map((rates) => (
                <dl key={rates.categorySlug} className="rounded-xl border border-border bg-elevated p-3 text-small">
                  <dt className="font-bold text-text">{categoryNames[rates.categorySlug] ?? rates.categorySlug}</dt>
                  <dd className="mt-1 grid grid-cols-2 gap-1 text-text-secondary">
                    <span>Bandeirada: {formatCentsBRL(rates.baseCents)}</span>
                    <span>Por km: {formatCentsBRL(rates.perKmCents)}</span>
                    <span>Por min: {formatCentsBRL(rates.perMinuteCents)}</span>
                    <span>Mínima: {formatCentsBRL(rates.minimumFareCents)}</span>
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
