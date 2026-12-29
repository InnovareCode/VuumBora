import { useId, useState } from 'react';
import { Link2 } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { privacyRiskCaseConflictMessage } from '../../lib/privacyFeedback';
import { errorMessage, type ApiError, type PrivacyRequestDetail } from '../../api';

/** Conflitos que recarregar resolve; nos outros o código digitado é que está errado, e recarregar só apagaria o aviso. */
function needsReload(error: ApiError): boolean {
  return error.kind === 'conflict' && ['request_closed', 'request_conflict', 'risk_case_already_linked'].includes(error.reason);
}

/**
 * Ligar o pedido de revisão de decisão automatizada (art. 20, fase L7) ao caso do antifraude. O código é
 * COLADO, não escolhido numa lista: `suporte` atende esta fila mas não enxerga os casos (`RISK_CASE_ROLES`),
 * então recebe o código de quem enxerga. O servidor confere que o caso é da mesma conta do titular.
 */
export function LinkRiskCaseDialog({
  requestId,
  expectedVersion,
  onLinked,
  onForbidden,
  onConflict,
  onClose,
}: {
  readonly requestId: string;
  readonly expectedVersion: number;
  readonly onLinked: (detail: PrivacyRequestDetail) => void;
  readonly onForbidden: () => void;
  /**
   * O pedido mudou enquanto o diálogo estava aberto — quem chama fecha, recarrega e mostra a mensagem. Ela
   * não pode ficar aqui dentro: recarregar desmonta o diálogo, e o aviso sumiria antes de ser lido.
   */
  readonly onConflict: (message: string) => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const [riskCaseId, setRiskCaseId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const empty = riskCaseId.trim().length === 0;

  async function handleLink() {
    if (empty || pending) return;
    setPending(true);
    setError(null);
    const outcome = await api.privacy.linkRiskCase(requestId, { riskCaseId: riskCaseId.trim(), expectedVersion });
    setPending(false);
    if (outcome.ok) {
      onLinked(outcome.data);
      return;
    }
    if (outcome.error.kind === 'forbidden') {
      onForbidden();
      return;
    }
    if (outcome.error.kind === 'validation' && outcome.error.fields['riskCaseId']) {
      setError(outcome.error.fields['riskCaseId']);
      return;
    }
    const message = privacyRiskCaseConflictMessage(outcome.error) ?? errorMessage(outcome.error);
    if (needsReload(outcome.error)) onConflict(message);
    else setError(message);
  }

  return (
    <Dialog
      titleId={titleId}
      title="Vincular ao caso do antifraude"
      onClose={onClose}
      busy={pending}
      footer={
        <div className="flex flex-wrap justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="min-h-11 rounded-pill px-4 py-2.5 text-small font-bold text-text-secondary outline-none transition-colors hover:text-text focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void handleLink()}
            aria-disabled={empty || pending}
            className="flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {pending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <Link2 className="h-4 w-4" aria-hidden="true" />}
            {pending ? 'Vinculando…' : 'Vincular'}
          </button>
        </div>
      }
    >
      <p className="text-small text-text-secondary">
        O caso passa para prioridade alta, e vincular não muda a decisão nem libera a conta. O vínculo não pode ser desfeito por aqui: confira o código antes.
      </p>

      <div className="mt-4">
        <label htmlFor={inputId} className="mb-1.5 block text-small font-semibold text-text">
          Código do caso
        </label>
        <input
          id={inputId}
          type="text"
          value={riskCaseId}
          onChange={(e) => {
            setRiskCaseId(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleLink();
            }
          }}
          disabled={pending}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error !== null}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          className="h-12 w-full rounded-xl border border-border-control bg-input px-3 text-body text-text outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
        />
        <p id={hintId} className="mt-1.5 text-caption text-text-muted">
          Está na tela do caso, em Segurança › Casos. Se você não tem acesso a ela, peça o código a quem cuida dos casos.
        </p>
      </div>

      {error && (
        <p id={errorId} role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
          {error}
        </p>
      )}
    </Dialog>
  );
}
