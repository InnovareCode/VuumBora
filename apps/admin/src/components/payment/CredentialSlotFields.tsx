import { controlClass } from '../email/SettingField';
import { SecretBadge } from '../integrations/SecretBadge';
import type { GatewayCredentialsView } from '../../api';

/**
 * Os três campos de UM ambiente (produção OU sandbox) do gateway de pagamento — reaproveitado duas vezes
 * em `ProviderForm` (mesmo desenho, dados diferentes) em vez de duplicar o JSX. `accessToken`/
 * `webhookSecret` nunca voltam a ser exibidos (contrato); `publicKey` não é segredo, é texto normal.
 */
export function CredentialSlotFields({
  idPrefix,
  legend,
  saved,
  accessToken,
  onAccessTokenChange,
  accessTokenError,
  accessTokenRef,
  webhookSecret,
  onWebhookSecretChange,
  webhookSecretError,
  webhookSecretRef,
  publicKey,
  onPublicKeyChange,
  publicKeyError,
  publicKeyRef,
  onRemove,
  removeDisabled,
}: {
  readonly idPrefix: string;
  readonly legend: string;
  readonly saved: GatewayCredentialsView;
  readonly accessToken: string;
  readonly onAccessTokenChange: (value: string) => void;
  readonly accessTokenError?: string;
  readonly accessTokenRef?: (el: HTMLInputElement | null) => void;
  readonly webhookSecret: string;
  readonly onWebhookSecretChange: (value: string) => void;
  readonly webhookSecretError?: string;
  readonly webhookSecretRef?: (el: HTMLInputElement | null) => void;
  readonly publicKey: string;
  readonly onPublicKeyChange: (value: string) => void;
  readonly publicKeyError?: string;
  readonly publicKeyRef?: (el: HTMLInputElement | null) => void;
  readonly onRemove: () => void;
  readonly removeDisabled: boolean;
}) {
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <fieldset className="min-w-0 space-y-4 rounded-xl border border-border bg-elevated p-4">
      <legend className="px-1 text-small font-bold text-text">{legend}</legend>

      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <label htmlFor={id('accessToken')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
            Chave de acesso (access token)
          </label>
          <SecretBadge state={saved.accessToken} />
        </div>
        <input
          id={id('accessToken')}
          ref={accessTokenRef}
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={saved.accessToken === 'set' ? '•••••••••••••••••••• (salva — digite só para trocar)' : ''}
          value={accessToken}
          onChange={(e) => onAccessTokenChange(e.target.value)}
          aria-invalid={accessTokenError ? true : undefined}
          aria-describedby={accessTokenError ? id('accessToken-error') : undefined}
          className={controlClass}
        />
        {accessTokenError && (
          <p id={id('accessToken-error')} className="text-caption font-semibold text-danger">
            {accessTokenError}
          </p>
        )}
      </div>

      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <label htmlFor={id('webhookSecret')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
            Chave do webhook
          </label>
          <SecretBadge state={saved.webhookSecret} />
        </div>
        <input
          id={id('webhookSecret')}
          ref={webhookSecretRef}
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={saved.webhookSecret === 'set' ? '•••••••••••••••••••• (salva — digite só para trocar)' : ''}
          value={webhookSecret}
          onChange={(e) => onWebhookSecretChange(e.target.value)}
          aria-invalid={webhookSecretError ? true : undefined}
          aria-describedby={webhookSecretError ? id('webhookSecret-error') : undefined}
          className={controlClass}
        />
        {webhookSecretError && (
          <p id={id('webhookSecret-error')} className="text-caption font-semibold text-danger">
            {webhookSecretError}
          </p>
        )}
      </div>

      <div className="min-w-0 space-y-1.5">
        <label htmlFor={id('publicKey')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
          Chave pública
        </label>
        <input
          id={id('publicKey')}
          ref={publicKeyRef}
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={publicKey}
          onChange={(e) => onPublicKeyChange(e.target.value)}
          aria-invalid={publicKeyError ? true : undefined}
          aria-describedby={[publicKeyError ? id('publicKey-error') : null, id('publicKey-hint')].filter(Boolean).join(' ')}
          className={controlClass}
        />
        {publicKeyError ? (
          <p id={id('publicKey-error')} className="text-caption font-semibold text-danger">
            {publicKeyError}
          </p>
        ) : (
          <p id={id('publicKey-hint')} className="text-caption text-text-muted">
            Não é segredo — vai para o app para tokenizar cartão. Em branco não altera a salva.
          </p>
        )}
      </div>

      <button
        type="button"
        aria-disabled={removeDisabled}
        onClick={(e) => {
          if (removeDisabled) e.preventDefault();
          else onRemove();
        }}
        className="text-caption font-bold text-danger underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:text-text-muted aria-disabled:no-underline"
      >
        Remover credenciais salvas deste ambiente
      </button>
    </fieldset>
  );
}
