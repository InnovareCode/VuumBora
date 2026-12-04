import { useState, type FormEvent } from 'react';
import { Gauge } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { ErrorState, LoadingState } from '../components/RequestState';
import { DispatchSettingsForm } from '../components/dispatch/DispatchSettingsForm';
import { controlClass } from '../components/email/SettingField';
import { useDispatchSettings } from '../hooks/useDispatchSettings';
import { errorMessage } from '../api';

const DEFAULT_CITY_CODE = 'natal';

/**
 * Despacho por cidade (G5) — dono e operação, sem reautenticação. Só `natal` existe hoje
 * (`apps/api/src/domain/driver-onboarding.ts::DRIVER_CITY_CODE`); o campo de cidade existe para quando
 * houver outra, sem precisar de tela nova.
 */
export function DispatchSettingsPage() {
  const [cityCode, setCityCode] = useState(DEFAULT_CITY_CODE);
  const [cityInput, setCityInput] = useState(DEFAULT_CITY_CODE);
  const { state, apply, retry } = useDispatchSettings(cityCode);

  function handleCitySubmit(event: FormEvent) {
    event.preventDefault();
    const next = cityInput.trim().toLowerCase();
    if (!next) return;
    setCityCode(next);
  }

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="Despacho"
          icon={Gauge}
          description="Tempo de oferta, raio de busca, limite de candidatos, validade da cotação e regras do motorista favorito, por cidade."
        />
      }
      toolbar={
        <form onSubmit={handleCitySubmit} className="flex flex-wrap items-end gap-3">
          <label className="space-y-1.5">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-text-secondary">Cidade</span>
            <input
              type="text"
              value={cityInput}
              onChange={(e) => setCityInput(e.target.value)}
              placeholder="natal"
              className={`${controlClass} h-11 w-40`}
            />
          </label>
          <button
            type="submit"
            className="flex h-11 items-center justify-center rounded-xl border border-border px-5 text-small font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
          >
            Carregar
          </button>
        </form>
      }
    >
      {state.status === 'loading' && <LoadingState label="Carregando…" />}
      {state.status === 'error' && <ErrorState message={errorMessage(state.error)} onRetry={retry} />}

      {state.status === 'ready' && (
        <section className="rounded-xxl border border-border bg-surface p-5 sm:p-6">
          <DispatchSettingsForm cityCode={cityCode} settings={state.data} onChanged={apply} onConflict={retry} />
        </section>
      )}
    </Page>
  );
}
