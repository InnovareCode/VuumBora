import { useEffect, useId, useRef, useState } from 'react';
import { Ban } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { errorMessage, CANCEL_REASON_MAX_LENGTH, CANCEL_REASON_MIN_LENGTH, type AdminCancelTripResult } from '../../api';
import { createIdempotencyKey } from '../../lib/idempotency';

/**
 * Saída administrativa de uma corrida (`POST /trips/:id/cancel`, N18). Motivo obrigatório, 1 a 300
 * caracteres (régua PRÓPRIA desta rota — não a de 10-500 da suspensão de motorista). Corrida já
 * terminal (concluída, cancelada ou sem motorista) vira `409 conflict` com `reason: 'invalid_transition'`.
 */
export function CancelTripDialog({
  tripId,
  onCancelled,
  onForbidden,
  onClose,
}: {
  readonly tripId: string;
  readonly onCancelled: (result: AdminCancelTripResult) => void;
  /** 403: o papel perdeu o acesso — a página fecha o diálogo e tira a corrida da tela. */
  readonly onForbidden: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const reasonId = useId();
  const hintId = useId();
  const fieldErrorId = useId();
  const [idempotencyKey] = useState(createIdempotencyKey);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (errorTick === 0) return;
    if (fieldError) reasonRef.current?.focus();
    else errorRef.current?.focus();
  }, [errorTick, fieldError]);

  const trimmed = reason.trim();
  const canSubmit = trimmed.length >= CANCEL_REASON_MIN_LENGTH && trimmed.length <= CANCEL_REASON_MAX_LENGTH && !pending;

  async function handleConfirm() {
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    setFieldError(null);
    const result = await api.adminTrip.cancel(tripId, { reason: trimmed }, idempotencyKey);
    setPending(false);
    if (result.ok) {
      onCancelled(result.data);
      return;
    }
    if (result.error.kind === 'forbidden') {
      onForbidden();
      return;
    }
    if (result.error.kind === 'validation' && result.error.fields['reason'] !== undefined) {
      setFieldError(result.error.fields['reason'] || 'Informe o motivo (até 300 caracteres).');
    } else if (result.error.kind === 'conflict' && result.error.reason === 'invalid_transition') {
      setError('Esta corrida já terminou enquanto o diálogo estava aberto — ela não pode mais ser cancelada por aqui.');
    } else {
      setError(errorMessage(result.error));
    }
    setErrorTick((tick) => tick + 1);
  }

  const describedBy = fieldError ? `${hintId} ${fieldErrorId}` : hintId;

  return (
    <Dialog
      titleId={titleId}
      title="Cancelar corrida"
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
            Voltar
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            aria-disabled={!canSubmit}
            className="flex min-h-11 items-center gap-2 rounded-pill bg-danger-fill px-5 py-2.5 text-small font-bold text-white outline-none transition-[filter] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:brightness-75"
          >
            {pending ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
            ) : (
              <Ban className="h-4 w-4" aria-hidden="true" />
            )}
            {pending ? 'Cancelando…' : 'Confirmar cancelamento'}
          </button>
        </div>
      }
    >
      <p className="text-small text-text-secondary">
        Esta é a saída administrativa de uma corrida travada: o passageiro e o motorista são avisados de que ela foi
        cancelada pelo suporte. Esta ação não pode ser desfeita.
      </p>

      <div className="mt-4">
        <label htmlFor={reasonId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
          Motivo do cancelamento
        </label>
        <textarea
          ref={reasonRef}
          id={reasonId}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setFieldError(null);
          }}
          rows={3}
          required
          maxLength={CANCEL_REASON_MAX_LENGTH}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={describedBy}
          readOnly={pending}
          placeholder="Ex.: motorista relatou pane no veículo e a corrida ficou travada."
          className="w-full rounded-xl border border-border-control bg-screen px-3 py-2.5 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info aria-invalid:border-danger"
        />
        <p id={hintId} className="mt-1.5 text-caption text-text-muted">
          Obrigatório, até {CANCEL_REASON_MAX_LENGTH} caracteres.
        </p>
        {fieldError && (
          <p id={fieldErrorId} className="mt-1.5 text-caption font-semibold text-danger">
            {fieldError}
          </p>
        )}
      </div>

      {error && (
        <p ref={errorRef} tabIndex={-1} role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text outline-none">
          {error}
        </p>
      )}
    </Dialog>
  );
}
