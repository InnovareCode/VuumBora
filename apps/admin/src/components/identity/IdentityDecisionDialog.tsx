import { useState } from 'react';
import { Ban, CheckCircle2, HelpCircle, type LucideIcon } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type IdentityCheckDecisionResult, type IdentityDecision } from '../../api';
import { createIdempotencyKey } from '../../lib/idempotency';

interface DecisionCopy {
  readonly title: string;
  readonly icon: LucideIcon;
  readonly body: (driverName: string) => string;
  readonly confirmLabel: string;
  readonly pendingLabel: string;
  readonly tone: 'cta' | 'danger';
}

const COPY: Readonly<Record<IdentityDecision, DecisionCopy>> = {
  match: {
    title: 'Confirmar que é a mesma pessoa',
    icon: CheckCircle2,
    body: (driverName) => `A selfie de conferência bate com a foto aprovada de ${driverName}. Ele continua online normalmente.`,
    confirmLabel: 'Confirmar',
    pendingLabel: 'Confirmando…',
    tone: 'cta',
  },
  unclear: {
    title: 'Pedir nova selfie',
    icon: HelpCircle,
    body: (driverName) => `Não dá para confirmar pela imagem. ${driverName} vai precisar enviar outra selfie para continuar online.`,
    confirmLabel: 'Pedir nova selfie',
    pendingLabel: 'Enviando…',
    tone: 'cta',
  },
  different_person: {
    title: 'Marcar como outra pessoa',
    icon: Ban,
    body: (driverName) => `A conta de ${driverName} será suspensa na hora. Use só quando tiver certeza de que não é a mesma pessoa da foto aprovada.`,
    confirmLabel: 'Confirmar e suspender',
    pendingLabel: 'Suspendendo…',
    tone: 'danger',
  },
};

/**
 * Confirmação das três decisões da conferência de selfie (contrato: "É a mesma pessoa" / "Não dá para
 * ver bem" / "É outra pessoa" — esta última pede confirmação e avisa que suspende na hora). Um diálogo
 * só, parametrizado por `decision`, em vez de três componentes quase iguais.
 */
export function IdentityDecisionDialog({
  checkId,
  driverName,
  decision,
  onDecided,
  onConflict,
  onForbidden,
  onClose,
}: {
  readonly checkId: string;
  readonly driverName: string;
  readonly decision: IdentityDecision;
  readonly onDecided: (result: IdentityCheckDecisionResult) => void;
  /** 409: alguém decidiu esta conferência enquanto a confirmação estava aberta. */
  readonly onConflict: () => void;
  readonly onForbidden: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const copy = COPY[decision];
  const Icon = copy.icon;
  const [idempotencyKey] = useState(createIdempotencyKey);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await api.identityCheck.decide(checkId, decision, idempotencyKey);
    setPending(false);
    if (result.ok) {
      onDecided(result.data);
      return;
    }
    if (result.error.kind === 'conflict') {
      onConflict();
      return;
    }
    if (result.error.kind === 'forbidden') {
      onForbidden();
      return;
    }
    setError(errorMessage(result.error));
  }

  const confirmClassName =
    copy.tone === 'danger'
      ? 'flex min-h-11 items-center gap-2 rounded-pill bg-danger-fill px-5 py-2.5 text-small font-bold text-white outline-none transition-[filter] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-wait aria-disabled:brightness-75'
      : 'flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-wait';
  // Mesmo par já usado em `ApproveDocumentDialog`/`SuspendDriverDialog`: a cor do spinner precisa ser a
  // do TEXTO do próprio botão (classe arbitrária, não `current` — nunca usado antes neste painel).
  const spinnerClassName =
    copy.tone === 'danger'
      ? 'h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white'
      : 'h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta';

  return (
    <Dialog
      titleId={`identity-decision-${checkId}`}
      title={copy.title}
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
          <button type="button" onClick={() => void handleConfirm()} aria-disabled={pending} className={confirmClassName}>
            {pending ? (
              <span className={spinnerClassName} aria-hidden="true" />
            ) : (
              <Icon className="h-4 w-4" aria-hidden="true" />
            )}
            {pending ? copy.pendingLabel : copy.confirmLabel}
          </button>
        </div>
      }
    >
      <p className="text-small text-text-secondary">{copy.body(driverName)}</p>

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
          {error}
        </p>
      )}
    </Dialog>
  );
}
