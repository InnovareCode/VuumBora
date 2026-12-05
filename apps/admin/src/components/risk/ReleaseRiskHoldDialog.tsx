import { useEffect, useId, useRef, useState } from 'react';
import { ShieldOff } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { createIdempotencyKey } from '../../lib/idempotency';
import { riskActionConflictMessage } from '../../lib/riskFeedback';
import { RESOLUTION_NOTE_MAX_LENGTH, RESOLUTION_NOTE_MIN_LENGTH, errorMessage, type ReleaseRiskHoldResult, type RiskHoldKind } from '../../api';

const EFFECT_TEXT: Readonly<Record<RiskHoldKind, string>> = {
  // Decisão explícita (§A6, pedida no handoff): soltar `no_new_offers` NÃO coloca o motorista de volta ao
  // ar na hora — não existe gatilho simétrico ao que força offline; o app dele só volta a poder ligar o
  // status na PRÓXIMA vez que abrir (nunca o sistema "decidindo" que ele está disponível de novo).
  no_new_offers: 'Depois de liberada, o motorista NÃO volta a ficar disponível na hora — ele só volta a poder ficar online na próxima vez que abrir o app.',
  no_new_trips: 'Depois de liberada, o passageiro volta a poder pedir corrida normalmente.',
};

/**
 * Soltar uma contenção ISOLADA antes do prazo (§A6) — fora do fluxo de `resolve` (que também libera
 * contenções, mas como efeito de uma decisão sobre o CASO). Mesmo molde de `ResolveRiskCaseDialog`:
 * decisão de caso/contenção, SEM step-up, mas com nota obrigatória e `Idempotency-Key`.
 */
export function ReleaseRiskHoldDialog({
  holdId,
  holdKind,
  onReleased,
  onForbidden,
  onConflict,
  onClose,
}: {
  readonly holdId: string;
  readonly holdKind: RiskHoldKind;
  readonly onReleased: (result: ReleaseRiskHoldResult) => void;
  /** 403: o acesso à ação em si caiu (ex.: sessão trocou de papel). */
  readonly onForbidden: () => void;
  /** 409 `hold_already_released`: outra aba liberou primeiro — quem chama recarrega o detalhe. */
  readonly onConflict: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const noteId = useId();
  const hintId = useId();
  const [idempotencyKey] = useState(createIdempotencyKey);
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (errorTick === 0) return;
    if (fieldError) noteRef.current?.focus();
    else errorRef.current?.focus();
  }, [errorTick, fieldError]);

  const trimmed = note.trim();
  const canSubmit = trimmed.length >= RESOLUTION_NOTE_MIN_LENGTH && trimmed.length <= RESOLUTION_NOTE_MAX_LENGTH && !pending;

  async function handleConfirm() {
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    setFieldError(null);
    const result = await api.risk.releaseHold(holdId, { note: trimmed }, idempotencyKey);
    setPending(false);
    if (result.ok) {
      onReleased(result.data);
      return;
    }
    if (result.error.kind === 'forbidden') {
      onForbidden();
      return;
    }
    if (result.error.kind === 'validation') {
      setFieldError(result.error.fields['note'] || `Informe a nota (${RESOLUTION_NOTE_MIN_LENGTH} a ${RESOLUTION_NOTE_MAX_LENGTH} caracteres).`);
      setErrorTick((tick) => tick + 1);
      return;
    }
    const conflictMessage = riskActionConflictMessage(result.error);
    if (conflictMessage) {
      setError(conflictMessage);
      onConflict();
    } else {
      setError(errorMessage(result.error));
    }
    setErrorTick((tick) => tick + 1);
  }

  const describedBy = fieldError ? `${hintId} ${noteId}-error` : hintId;

  return (
    <Dialog
      titleId={titleId}
      title="Liberar contenção"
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
            aria-disabled={!canSubmit}
            className="flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {pending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <ShieldOff className="h-4 w-4" aria-hidden="true" />}
            {pending ? 'Liberando…' : 'Confirmar liberação'}
          </button>
        </div>
      }
    >
      <p className="text-small leading-relaxed text-text-secondary">{EFFECT_TEXT[holdKind]}</p>

      <div className="mt-4">
        <label htmlFor={noteId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
          Nota da liberação
        </label>
        <textarea
          ref={noteRef}
          id={noteId}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setFieldError(null);
          }}
          rows={3}
          required
          maxLength={RESOLUTION_NOTE_MAX_LENGTH}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={describedBy}
          readOnly={pending}
          placeholder="Ex.: cliente confirmou por telefone que o pico de cancelamentos foi culpa de um bug do app."
          className="w-full rounded-xl border border-border-control bg-screen px-3 py-2.5 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info aria-invalid:border-danger"
        />
        <p id={hintId} className="mt-1.5 text-caption text-text-muted">
          Obrigatória, de {RESOLUTION_NOTE_MIN_LENGTH} a {RESOLUTION_NOTE_MAX_LENGTH} caracteres.
        </p>
        {fieldError && (
          <p id={`${noteId}-error`} className="mt-1.5 text-caption font-semibold text-danger">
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
