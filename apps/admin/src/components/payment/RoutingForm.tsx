import { useId, useState, type FormEvent } from 'react';
import { useApi } from '../../context/ApiContext';
import { NO_PROVIDER, type ApiError, type PaymentSettingsView, type ProviderAdminView, type RoutingPatchInput } from '../../api';
import { AuthAlert } from '../auth/AuthAlert';
import { StepUpDialog } from '../security/StepUpDialog';
import { controlClass } from '../email/SettingField';

type PendingSave = Omit<RoutingPatchInput, 'stepUp'>;

/** `Pix`/cartão podem ter fornecedores DIFERENTES, dono independente desde o primeiro dia (§2.3). */
export function RoutingForm({
  routing,
  providers,
  readOnly = false,
  onChanged,
  onConflict,
  onRuntimeChanged,
}: {
  readonly routing: PaymentSettingsView['routing'];
  readonly providers: readonly ProviderAdminView[];
  /** Papel sem permissão de escrita (ex.: `financeiro`) — mostra só quem está roteado, sem campo nem botão. */
  readonly readOnly?: boolean;
  readonly onChanged: (next: PaymentSettingsView['routing']) => void;
  readonly onConflict: () => void;
  readonly onRuntimeChanged: () => void;
}) {
  const api = useApi();
  const pixId = useId();
  const cardId = useId();
  const [pix, setPix] = useState(routing.pix);
  const [card, setCard] = useState(routing.card);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [pendingSave, setPendingSave] = useState<PendingSave | null>(null);

  const dirty = pix !== routing.pix || card !== routing.card;

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'conflict' && error.reason === 'config_conflict') {
      setConflict(true);
      setPendingSave(null);
      return true;
    }
    if (error.kind === 'payment_provider_not_ready') {
      setFormError(
        `O provedor "${error.provider}" não está pronto para atender ${error.family === 'pix' ? 'Pix' : 'cartão'}: falta ${error.missing.join(', ')}. Salve a credencial dele antes de rotear esta família para ele.`,
      );
      setPendingSave(null);
      return true;
    }
    return false;
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (pendingSave || !dirty) return;
    setFormError(null);
    setConflict(false);
    const patch: PendingSave = {
      ...(pix !== routing.pix ? { pix } : {}),
      ...(card !== routing.card ? { card } : {}),
      expectedConfigVersion: routing.configVersion,
    };
    setPendingSave(patch);
  }

  function applySaved(next: { readonly pix: string; readonly card: string; readonly configVersion: string }) {
    setPix(next.pix);
    setCard(next.card);
    setSaved(true);
    onChanged(next);
    onRuntimeChanged();
  }

  function options() {
    return (
      <>
        <option value={NO_PROVIDER}>Nenhum (família desligada)</option>
        {providers.map((p) => (
          <option key={p.provider} value={p.provider} disabled={!p.registered}>
            {p.displayName}
            {!p.registered ? ' — sem adaptador' : ''}
          </option>
        ))}
      </>
    );
  }

  function displayNameOf(id: string): string {
    if (id === NO_PROVIDER) return 'Nenhum (família desligada)';
    return providers.find((p) => p.provider === id)?.displayName ?? id;
  }

  if (readOnly) {
    return (
      <div className="space-y-3">
        <h2 className="text-subtitle font-bold text-text">Roteamento</h2>
        <dl className="grid gap-x-6 gap-y-2 text-small sm:grid-cols-2">
          <div>
            <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Pix</dt>
            <dd className="text-text">{displayNameOf(routing.pix)}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Cartão</dt>
            <dd className="text-text">{displayNameOf(routing.card)}</dd>
          </div>
        </dl>
        <p className="text-caption text-text-muted">Seu papel só pode ver o roteamento. Alterá-lo exige o papel "dono".</p>
      </div>
    );
  }

  return (
    <>
      <form onSubmit={handleSubmit} noValidate className="space-y-5" aria-labelledby={`${pixId}-title`}>
        <h2 id={`${pixId}-title`} className="text-subtitle font-bold text-text">
          Roteamento
        </h2>
        <p className="text-small text-text-secondary">Qual provedor atende cada família de pagamento — Pix e cartão podem ter fornecedores diferentes.</p>

        {conflict && (
          <AuthAlert kind="warning">
            Outra sessão salvou o roteamento antes da sua. Para não sobrescrever o que já foi gravado, recarregue e refaça a alteração.{' '}
            <button type="button" onClick={onConflict} className="font-bold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info">
              Recarregar
            </button>
          </AuthAlert>
        )}
        {formError && <AuthAlert kind="error">{formError}</AuthAlert>}

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={pixId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Pix
            </label>
            <select
              id={pixId}
              value={pix}
              onChange={(e) => {
                setPix(e.target.value);
                setSaved(false);
              }}
              className={controlClass}
            >
              {options()}
            </select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={cardId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Cartão
            </label>
            <select
              id={cardId}
              value={card}
              onChange={(e) => {
                setCard(e.target.value);
                setSaved(false);
              }}
              className={controlClass}
            >
              {options()}
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
          <button
            type="submit"
            aria-disabled={!dirty || pendingSave !== null}
            onClick={(e) => {
              if (!dirty || pendingSave !== null) e.preventDefault();
            }}
            className="flex h-12 items-center justify-center rounded-xl bg-cta px-6 text-body font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-cta"
          >
            Salvar
          </button>
          <p role="status" className="text-small font-medium text-text-secondary">
            {saved ? 'Roteamento salvo.' : dirty ? 'Há alterações não salvas.' : ''}
          </p>
        </div>
        <p className="text-caption text-text-muted">Para salvar, pedimos a sua senha de acesso ao painel e o código do app autenticador.</p>
      </form>

      {pendingSave && (
        <StepUpDialog
          title="Confirmar roteamento de pagamento"
          intro="Confirme que é você: isto decide qual provedor cobra cada família de pagamento. Sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Confirmar e salvar"
          pendingLabel="Salvando…"
          onClose={() => setPendingSave(null)}
          run={(stepUp) => api.payment.saveRouting({ ...pendingSave, stepUp })}
          onRejected={handleRejected}
          onDone={(next) => {
            setPendingSave(null);
            applySaved(next);
          }}
        />
      )}
    </>
  );
}
