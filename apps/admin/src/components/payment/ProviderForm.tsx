import { useId, useRef, useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type ApiError, type CredentialField, type PaymentEnvironment, type ProviderAdminView, type ProviderPatchInput } from '../../api';
import { AuthAlert } from '../auth/AuthAlert';
import { StepUpDialog } from '../security/StepUpDialog';
import { controlClass } from '../email/SettingField';
import { CredentialSlotFields } from './CredentialSlotFields';
import { ConnectionTestPanel } from '../integrations/ConnectionTestPanel';
import { SecretBadge } from '../integrations/SecretBadge';

type SlotName = 'production' | 'sandbox';
interface SlotForm {
  readonly accessToken: string;
  readonly webhookSecret: string;
  readonly publicKey: string;
}

function emptySlot(saved: { readonly publicKey: string | null }): SlotForm {
  return { accessToken: '', webhookSecret: '', publicKey: saved.publicKey ?? '' };
}

function slotDirty(form: SlotForm, saved: { readonly publicKey: string | null }): boolean {
  return form.accessToken !== '' || form.webhookSecret !== '' || form.publicKey.trim() !== (saved.publicKey ?? '').trim();
}

/** Pendente para a escrita (sem `stepUp` ainda — entra só no diálogo). */
type PendingSave = Omit<ProviderPatchInput, 'stepUp'>;
type PendingRemoval = { readonly environment: PaymentEnvironment; readonly fields: readonly CredentialField[] };

/**
 * Formulário de UM provedor de pagamento (hoje só FAKE existe) — ambiente, nome na fatura (statement
 * descriptor) e as credenciais dos dois ambientes. §3.2: TODA escrita aqui exige step-up, sempre — não há
 * caminho "sem diálogo" como no Mapbox (lá só o token é segredo; aqui tudo é segredo, dinheiro ou
 * roteamento de cobrança).
 */
export function ProviderForm({
  provider,
  productionInstance,
  readOnly = false,
  onChanged,
  onConflict,
  onRuntimeChanged,
}: {
  readonly provider: ProviderAdminView;
  /** FC6: esta instância não é de produção não pode selecionar `PRODUCTION` — a opção nem aparece como editável. */
  readonly productionInstance: boolean;
  /** Papel sem permissão de escrita (ex.: `financeiro`) — mostra só o estado, sem campo nem botão. O servidor é a proteção real; isto evita oferecer um formulário que só devolveria 403. */
  readonly readOnly?: boolean;
  readonly onChanged: (next: ProviderAdminView) => void;
  readonly onConflict: () => void;
  /** Ambiente/credencial mudou: `runtime.billingAvailable` pode ter mudado também — busca a visão agregada de novo. */
  readonly onRuntimeChanged: () => void;
}) {
  const api = useApi();
  const envId = useId();
  const descriptorId = useId();
  const descriptorRef = useRef<HTMLInputElement>(null);
  const accessTokenRefs = useRef<Partial<Record<SlotName, HTMLInputElement | null>>>({});

  const [environment, setEnvironment] = useState<PaymentEnvironment>(provider.environment);
  const [statementDescriptor, setStatementDescriptor] = useState(provider.statementDescriptor ?? '');
  const [production, setProduction] = useState<SlotForm>(() => emptySlot(provider.credentials.production));
  const [sandbox, setSandbox] = useState<SlotForm>(() => emptySlot(provider.credentials.sandbox));
  const [descriptorError, setDescriptorError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [pendingSave, setPendingSave] = useState<PendingSave | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(null);

  const descriptorChanged = statementDescriptor.trim() !== (provider.statementDescriptor ?? '').trim();
  const dirty = environment !== provider.environment || descriptorChanged || slotDirty(production, provider.credentials.production) || slotDirty(sandbox, provider.credentials.sandbox);

  function resetMessages() {
    setFormError(null);
    setDescriptorError(null);
    setConflict(false);
  }

  function buildPatch(): PendingSave | null {
    const descriptorTrimmed = statementDescriptor.trim();
    const productionPatch = slotDirty(production, provider.credentials.production)
      ? { ...(production.accessToken !== '' ? { accessToken: production.accessToken } : {}), ...(production.webhookSecret !== '' ? { webhookSecret: production.webhookSecret } : {}), ...(production.publicKey.trim() !== (provider.credentials.production.publicKey ?? '').trim() ? { publicKey: production.publicKey.trim() === '' ? null : production.publicKey.trim() } : {}) }
      : undefined;
    const sandboxPatch = slotDirty(sandbox, provider.credentials.sandbox)
      ? { ...(sandbox.accessToken !== '' ? { accessToken: sandbox.accessToken } : {}), ...(sandbox.webhookSecret !== '' ? { webhookSecret: sandbox.webhookSecret } : {}), ...(sandbox.publicKey.trim() !== (provider.credentials.sandbox.publicKey ?? '').trim() ? { publicKey: sandbox.publicKey.trim() === '' ? null : sandbox.publicKey.trim() } : {}) }
      : undefined;

    if (environment === provider.environment && !descriptorChanged && !productionPatch && !sandboxPatch) return null;

    return {
      ...(environment !== provider.environment ? { environment } : {}),
      ...(descriptorChanged ? { statementDescriptor: descriptorTrimmed === '' ? null : descriptorTrimmed } : {}),
      ...(productionPatch || sandboxPatch ? { credentials: { ...(productionPatch ? { production: productionPatch } : {}), ...(sandboxPatch ? { sandbox: sandboxPatch } : {}) } } : {}),
      ...(provider.configVersion !== null ? { expectedConfigVersion: provider.configVersion } : {}),
    };
  }

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'validation') {
      let handled = false;
      if ('environment' in error.fields) {
        setFormError('Ambiente inválido.');
        handled = true;
      }
      if ('statementDescriptor' in error.fields) {
        setDescriptorError('Até 13 caracteres, A-Z, 0-9 e espaço.');
        descriptorRef.current?.focus();
        handled = true;
      }
      if ('credentials' in error.fields) {
        setFormError('Alguma credencial não é válida — confira os campos preenchidos.');
        handled = true;
      }
      if (handled) {
        setPendingSave(null);
        return true;
      }
    }
    if (error.kind === 'conflict' && error.reason === 'config_conflict') {
      setConflict(true);
      setPendingSave(null);
      return true;
    }
    if (error.kind === 'payment_production_not_allowed' || error.kind === 'encryption_unavailable') {
      setFormError(errorMessage(error));
      setPendingSave(null);
      return true;
    }
    return false;
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (pendingSave || !dirty) return;
    resetMessages();
    const patch = buildPatch();
    if (!patch) return;
    setPendingSave(patch);
  }

  function applySaved(next: ProviderAdminView) {
    setEnvironment(next.environment);
    setStatementDescriptor(next.statementDescriptor ?? '');
    setProduction(emptySlot(next.credentials.production));
    setSandbox(emptySlot(next.credentials.sandbox));
    setSaved(true);
    onChanged(next);
    onRuntimeChanged();
  }

  function removalDisabled(slot: SlotName): boolean {
    const credentials = provider.credentials[slot];
    return credentials.accessToken === 'missing' && credentials.webhookSecret === 'missing' && credentials.publicKey === null;
  }

  if (readOnly) {
    return (
      <dl className="grid gap-x-6 gap-y-3 text-small sm:grid-cols-2">
        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Ambiente ativo</dt>
          <dd className="text-text">{provider.environment === 'PRODUCTION' ? 'Produção' : 'Homologação (sandbox)'}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Nome na fatura</dt>
          <dd className="text-text">{provider.effectiveStatementDescriptor}</dd>
        </div>
        <div className="flex items-center gap-2">
          <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Chave de acesso (produção)</dt>
          <SecretBadge state={provider.credentials.production.accessToken} />
        </div>
        <div className="flex items-center gap-2">
          <dt className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">Chave de acesso (sandbox)</dt>
          <SecretBadge state={provider.credentials.sandbox.accessToken} />
        </div>
        <p className="col-span-full text-caption text-text-muted">Seu papel só pode ver esta configuração. Alterar credencial, ambiente ou testar a conexão exige o papel "dono".</p>
      </dl>
    );
  }

  return (
    <>
      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {conflict && (
          <AuthAlert kind="warning">
            Outra sessão salvou este provedor antes da sua. Para não sobrescrever o que já foi gravado, recarregue e refaça a alteração.{' '}
            <button type="button" onClick={onConflict} className="font-bold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info">
              Recarregar
            </button>
          </AuthAlert>
        )}
        {formError && <AuthAlert kind="error">{formError}</AuthAlert>}

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={envId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Ambiente ativo
            </label>
            <select
              id={envId}
              value={environment}
              onChange={(e) => {
                setEnvironment(e.target.value as PaymentEnvironment);
                setSaved(false);
              }}
              aria-describedby={`${envId}-hint`}
              className={controlClass}
            >
              <option value="SANDBOX">Homologação (sandbox)</option>
              <option value="PRODUCTION" disabled={!productionInstance}>
                Produção{!productionInstance ? ' — indisponível nesta instância' : ''}
              </option>
            </select>
            <p id={`${envId}-hint`} className="text-caption text-text-muted">
              Qual par de credenciais (produção ou homologação) é usado para cobrar e para o teste de conexão.
              {!productionInstance && ' Esta instância não é de produção — "Produção" não pode ser selecionado aqui (FC6).'}
            </p>
          </div>

          <div className="min-w-0 space-y-1.5">
            <label htmlFor={descriptorId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Nome na fatura (statement descriptor)
            </label>
            <input
              id={descriptorId}
              ref={descriptorRef}
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={provider.effectiveStatementDescriptor}
              value={statementDescriptor}
              onChange={(e) => {
                setStatementDescriptor(e.target.value);
                setSaved(false);
                setDescriptorError(null);
              }}
              aria-invalid={descriptorError ? true : undefined}
              aria-describedby={[descriptorError ? `${descriptorId}-error` : null, `${descriptorId}-hint`].filter(Boolean).join(' ')}
              className={controlClass}
            />
            {descriptorError ? (
              <p id={`${descriptorId}-error`} className="text-caption font-semibold text-danger">
                {descriptorError}
              </p>
            ) : (
              <p id={`${descriptorId}-hint`} className="text-caption text-text-muted">
                Até 13 caracteres, A-Z, 0-9 e espaço. Em branco usa o padrão "VUUMBORA".
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <CredentialSlotFields
            idPrefix="payment-production"
            legend="Credenciais de produção"
            saved={provider.credentials.production}
            accessToken={production.accessToken}
            onAccessTokenChange={(v) => {
              setProduction((p) => ({ ...p, accessToken: v }));
              setSaved(false);
            }}
            accessTokenRef={(el) => {
              accessTokenRefs.current.production = el;
            }}
            webhookSecret={production.webhookSecret}
            onWebhookSecretChange={(v) => {
              setProduction((p) => ({ ...p, webhookSecret: v }));
              setSaved(false);
            }}
            publicKey={production.publicKey}
            onPublicKeyChange={(v) => {
              setProduction((p) => ({ ...p, publicKey: v }));
              setSaved(false);
            }}
            onRemove={() => setPendingRemoval({ environment: 'PRODUCTION', fields: ['accessToken', 'webhookSecret', 'publicKey'] })}
            removeDisabled={removalDisabled('production')}
          />
          <CredentialSlotFields
            idPrefix="payment-sandbox"
            legend="Credenciais de homologação (sandbox)"
            saved={provider.credentials.sandbox}
            accessToken={sandbox.accessToken}
            onAccessTokenChange={(v) => {
              setSandbox((s) => ({ ...s, accessToken: v }));
              setSaved(false);
            }}
            accessTokenRef={(el) => {
              accessTokenRefs.current.sandbox = el;
            }}
            webhookSecret={sandbox.webhookSecret}
            onWebhookSecretChange={(v) => {
              setSandbox((s) => ({ ...s, webhookSecret: v }));
              setSaved(false);
            }}
            publicKey={sandbox.publicKey}
            onPublicKeyChange={(v) => {
              setSandbox((s) => ({ ...s, publicKey: v }));
              setSaved(false);
            }}
            onRemove={() => setPendingRemoval({ environment: 'SANDBOX', fields: ['accessToken', 'webhookSecret', 'publicKey'] })}
            removeDisabled={removalDisabled('sandbox')}
          />
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-elevated px-4 py-3 text-caption text-text-secondary">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
          <p>
            Endereço do webhook (configure no painel do fornecedor): <code className="font-mono text-caption text-text">{provider.webhookUrl}</code>
          </p>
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
            {saved ? 'Configuração salva.' : dirty ? 'Há alterações não salvas.' : ''}
          </p>
        </div>
        <p className="text-caption text-text-muted">Para salvar ou remover credencial, pedimos a sua senha de acesso ao painel e o código do app autenticador.</p>
      </form>

      <ConnectionTestPanel
        title={`Testar a conexão (${provider.environment === 'PRODUCTION' ? 'produção' : 'homologação'})`}
        proves="A credencial ativa é aceita por uma chamada real do fornecedor, agora mesmo."
        doesNotProve="Não prova que o webhook chega, nem que uma cobrança real seria aprovada — é só a credencial sendo aceita."
        dirty={dirty}
        configured={(() => {
          const slot = provider.environment === 'PRODUCTION' ? provider.credentials.production : provider.credentials.sandbox;
          return slot.accessToken !== 'missing' && slot.webhookSecret !== 'missing';
        })()}
        notConfiguredHint="Salve a chave de acesso e a chave do webhook do ambiente ativo antes de testar."
        run={() => api.payment.testProvider(provider.provider)}
      />

      {pendingSave && (
        <StepUpDialog
          title="Confirmar alteração do gateway de pagamento"
          intro="Confirme que é você: esta credencial dá acesso ao gateway que processa pagamentos. Sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Confirmar e salvar"
          pendingLabel="Salvando…"
          onClose={() => setPendingSave(null)}
          run={(stepUp) => api.payment.saveProvider(provider.provider, { ...pendingSave, stepUp })}
          onRejected={handleRejected}
          onDone={(next) => {
            setPendingSave(null);
            applySaved(next);
          }}
        />
      )}

      {pendingRemoval && (
        <StepUpDialog
          title="Confirmar remoção de credencial"
          intro={`Confirme que é você: isto remove a chave de acesso, a chave do webhook e a chave pública do ambiente de ${pendingRemoval.environment === 'PRODUCTION' ? 'produção' : 'homologação'}. Sua senha de acesso ao painel e o código do app autenticador.`}
          submitLabel="Confirmar e remover"
          pendingLabel="Removendo…"
          danger
          onClose={() => setPendingRemoval(null)}
          run={(stepUp) => api.payment.removeCredentials(provider.provider, { ...pendingRemoval, ...(provider.configVersion !== null ? { expectedConfigVersion: provider.configVersion } : {}), stepUp })}
          onRejected={(error) => {
            if (error.kind === 'conflict' && error.reason === 'config_conflict') {
              setConflict(true);
              setPendingRemoval(null);
              return true;
            }
            return false;
          }}
          onDone={(next) => {
            setPendingRemoval(null);
            applySaved(next);
          }}
        />
      )}
    </>
  );
}
