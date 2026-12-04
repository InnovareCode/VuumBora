import { useEffect, useId, useRef, useState } from 'react';
import { LockOpen } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type PassengerUnblock } from '../../api';
import { createIdempotencyKey } from '../../lib/idempotency';

/**
 * Desbloquear a conta do passageiro (`POST /passengers/:id/unblock`, A-BLOQ). Sem motivo — é a saída
 * reversível (ver o cabeçalho de `passenger-moderation-service.ts`). Desbloquear quem já está desbloqueado
 * devolve a reversão original. Quem NÃO está bloqueado vira `409 passenger_not_blocked`.
 */
export function UnblockPassengerDialog({
  passengerId,
  onUnblocked,
  onForbidden,
  onClose,
}: {
  readonly passengerId: string;
  readonly onUnblocked: (unblock: PassengerUnblock) => void;
  /** 403: o papel perdeu o acesso — a tela fecha o diálogo. */
  readonly onForbidden: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const [idempotencyKey] = useState(createIdempotencyKey);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (errorTick === 0) return;
    errorRef.current?.focus();
  }, [errorTick]);

  async function handleConfirm() {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await api.adminPassenger.unblock(passengerId, idempotencyKey);
    setPending(false);
    if (result.ok) {
      onUnblocked(result.data);
      return;
    }
    if (result.error.kind === 'forbidden') {
      onForbidden();
      return;
    }
    if (result.error.kind === 'conflict' && result.error.reason === 'passenger_not_blocked') {
      setError('Este passageiro não está bloqueado.');
    } else {
      setError(errorMessage(result.error));
    }
    setErrorTick((tick) => tick + 1);
  }

  return (
    <Dialog
      titleId={titleId}
      title="Desbloquear passageiro"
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
            onClick={() => void handleConfirm()}
            disabled={pending}
            className="flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" />
            ) : (
              <LockOpen className="h-4 w-4" aria-hidden="true" />
            )}
            {pending ? 'Desbloqueando…' : 'Confirmar desbloqueio'}
          </button>
        </div>
      }
    >
      <p className="text-small text-text-secondary">
        O passageiro volta a poder entrar no app e pedir corridas. Esta ação pode ser desfeita bloqueando de novo, mas{' '}
        <strong className="font-bold text-text">não devolve nenhuma corrida que o bloqueio tenha cancelado</strong>.
      </p>

      {error && (
        <p ref={errorRef} tabIndex={-1} role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text outline-none">
          {error}
        </p>
      )}
    </Dialog>
  );
}
