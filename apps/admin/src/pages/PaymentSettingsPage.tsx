import { CreditCard } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { ErrorState, LoadingState } from '../components/RequestState';
import { PaymentStatusBanner } from '../components/payment/PaymentStatusBanner';
import { ProviderForm } from '../components/payment/ProviderForm';
import { RoutingForm } from '../components/payment/RoutingForm';
import { usePaymentSettings } from '../hooks/usePaymentSettings';
import { useAuth } from '../context/AuthContext';
import { errorMessage } from '../api';

/**
 * Gateway de pagamento (F3, segunda metade de CFG-F3) — só `dono` escreve, `dono`/`financeiro` leem (o
 * menu já restringe por `PAYMENT_READ_ROLES`; o servidor é a proteção real). Hoje só existe o provedor
 * FAKE — a tela diz isso sem rodeio (`PaymentStatusBanner`), em vez de deixar o operador supor que salvar
 * aqui liga cobrança de verdade.
 */
export function PaymentSettingsPage() {
  const { admin } = useAuth();
  const isOwner = admin?.role === 'dono';
  const { state, applyProvider, applyRouting, refreshRuntime, retry } = usePaymentSettings();

  return (
    <Page
      width="form"
      header={<PageHeader title="Pagamentos" icon={CreditCard} description="Provedor de cobrança, credenciais e roteamento de Pix e cartão." />}
    >
      {state.status === 'loading' && <LoadingState label="Carregando…" />}
      {state.status === 'error' && <ErrorState message={errorMessage(state.error)} onRetry={retry} />}

      {state.status === 'ready' && (
        <>
          <PaymentStatusBanner runtime={state.data.runtime} />

          <section className="space-y-5 rounded-xxl border border-border bg-surface p-5 sm:p-6" aria-labelledby="payment-routing-title">
            <RoutingForm routing={state.data.routing} providers={state.data.providers} readOnly={!isOwner} onChanged={applyRouting} onConflict={retry} onRuntimeChanged={refreshRuntime} />
          </section>

          {state.data.providers.map((provider) => (
            <section key={provider.provider} className="space-y-5 rounded-xxl border border-border bg-surface p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-subtitle font-bold text-text">Provedor: {provider.displayName}</h2>
                {!provider.registered && (
                  <span className="inline-flex shrink-0 items-center rounded-pill bg-warning/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-warning">
                    Sem adaptador no código
                  </span>
                )}
              </div>
              <p className="text-small text-text-secondary">
                Atende {provider.serves.pix && provider.serves.card ? 'Pix e cartão' : provider.serves.pix ? 'só Pix' : provider.serves.card ? 'só cartão' : 'nenhuma família ainda'}.
              </p>
              <ProviderForm
                provider={provider}
                productionInstance={state.data.runtime.productionInstance}
                readOnly={!isOwner}
                onChanged={applyProvider}
                onConflict={retry}
                onRuntimeChanged={refreshRuntime}
              />
            </section>
          ))}
        </>
      )}
    </Page>
  );
}
