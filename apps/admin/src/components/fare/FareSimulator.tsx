import { useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useFareSimulation } from '../../hooks/useFareSimulation';
import { formatCentsBRL } from './CurrencyCentsField';
import { controlClass } from '../email/SettingField';
import { LoadingState } from '../RequestState';
import type { FareSimulationRoute, FareTableDraft } from '../../api';

interface RouteRow {
  readonly id: string;
  readonly label: string;
  /** Texto digitado (aceita vírgula/ponto) — convertido para metros/segundos inteiros só ao simular. */
  readonly km: string;
  readonly minutes: string;
}

let rowCounter = 0;
function newRow(label: string, km: string, minutes: string): RouteRow {
  return { id: `route-${++rowCounter}`, label, km, minutes };
}

/** Os dois exemplos da própria decisão 7 ("conferência de ordem de grandeza") — já mostram ao dono que
 * a conta bate com o que ele leu no documento. */
function defaultRows(): RouteRow[] {
  return [newRow('Corrida de 5 km em 15 min', '5', '15'), newRow('Corrida de 2 km em 6 min', '2', '6')];
}

function parsePositiveNumber(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (normalized === '') return null;
  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Rotas digitadas (km/min, texto livre) convertidas para metros/segundos inteiros — nunca um valor
 * quebrado vai ao simulador (mesma regra de `ComputeFareInput`: arredondar antes, à vista). */
function toSimulationRoutes(rows: readonly RouteRow[]): readonly FareSimulationRoute[] {
  const routes: FareSimulationRoute[] = [];
  for (const row of rows) {
    const km = parsePositiveNumber(row.km);
    const minutes = parsePositiveNumber(row.minutes);
    if (km === null || minutes === null) continue;
    routes.push({ label: row.label, distanceM: Math.round(km * 1000), durationS: Math.round(minutes * 60) });
  }
  return routes;
}

/**
 * Simulador (G5): preço ao passageiro e ganho do motorista (taxa de 20% e de 25%) para o rascunho ATUAL
 * do formulário de tarifa — serve para o dono conferir o número antes de publicar, nunca depois.
 */
export function FareSimulator({ draft, categoryNames }: { readonly draft: FareTableDraft; readonly categoryNames: Readonly<Record<string, string>> }) {
  const idPrefix = useId();
  const [rows, setRows] = useState<RouteRow[]>(defaultRows);
  const routes = toSimulationRoutes(rows);
  const simulation = useFareSimulation(draft, routes);

  function updateRow(id: string, patch: Partial<RouteRow>) {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  return (
    <div className="space-y-4">
      <p className="text-small text-text-secondary">
        Mostra o preço ao passageiro e o repasse ao motorista (taxa de 20% e de 25%) para os valores que você está digitando agora — antes de publicar.
      </p>

      <div className="space-y-3">
        {rows.map((row, index) => (
          <div key={row.id} className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-elevated p-3 sm:grid-cols-[1fr_auto_auto_auto]">
            <div className="min-w-0 space-y-1">
              <label htmlFor={`${idPrefix}-label-${row.id}`} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                Rota
              </label>
              <input
                id={`${idPrefix}-label-${row.id}`}
                type="text"
                value={row.label}
                onChange={(e) => updateRow(row.id, { label: e.target.value })}
                className={controlClass}
                placeholder={`Rota ${index + 1}`}
              />
            </div>
            <div className="w-28 space-y-1">
              <label htmlFor={`${idPrefix}-km-${row.id}`} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                Distância (km)
              </label>
              <input id={`${idPrefix}-km-${row.id}`} type="text" inputMode="decimal" value={row.km} onChange={(e) => updateRow(row.id, { km: e.target.value })} className={controlClass} />
            </div>
            <div className="w-28 space-y-1">
              <label htmlFor={`${idPrefix}-min-${row.id}`} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                Duração (min)
              </label>
              <input
                id={`${idPrefix}-min-${row.id}`}
                type="text"
                inputMode="decimal"
                value={row.minutes}
                onChange={(e) => updateRow(row.id, { minutes: e.target.value })}
                className={controlClass}
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                disabled={rows.length <= 1}
                aria-label={`Remover rota ${row.label || index + 1}`}
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-border text-text-secondary outline-none transition-colors hover:border-danger/40 hover:text-danger focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setRows((prev) => (prev.length >= 10 ? prev : [...prev, newRow('', '', '')]))}
        disabled={rows.length >= 10}
        className="flex min-h-11 items-center gap-2 rounded-pill border border-border px-4 text-small font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Adicionar rota
      </button>

      {simulation.status === 'loading' && <LoadingState label="Calculando…" />}
      {simulation.status === 'error' && <p role="alert" className="text-small font-semibold text-danger">{simulation.error}</p>}

      {simulation.status === 'ready' && (
        <div className="overflow-x-auto rounded-xxl border border-border bg-surface">
          <table className="w-full text-left text-small">
            <thead>
              <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                <th scope="col" className="px-4 py-3">Rota</th>
                <th scope="col" className="px-4 py-3">Categoria</th>
                <th scope="col" className="px-4 py-3">Preço ao passageiro</th>
                <th scope="col" className="px-4 py-3">Motorista (taxa 20%)</th>
                <th scope="col" className="px-4 py-3">Motorista (taxa 25%)</th>
              </tr>
            </thead>
            <tbody>
              {simulation.data.rows.map((row, i) => (
                <tr key={`${row.routeIndex}-${row.categorySlug}-${i}`} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 align-middle text-text-secondary">{rows[row.routeIndex]?.label || `Rota ${row.routeIndex + 1}`}</td>
                  <td className="px-4 py-3 align-middle font-semibold text-text">{categoryNames[row.categorySlug] ?? row.categorySlug}</td>
                  <td className="px-4 py-3 align-middle font-mono tabular-nums text-text">{formatCentsBRL(row.passengerPriceCents)}</td>
                  <td className="px-4 py-3 align-middle font-mono tabular-nums text-text-secondary">{formatCentsBRL(row.driverEarningsCents.fee20)}</td>
                  <td className="px-4 py-3 align-middle font-mono tabular-nums text-text-secondary">{formatCentsBRL(row.driverEarningsCents.fee25)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
