import { useEffect, useId, useRef, useState } from 'react';
import { Gavel } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { useAuth } from '../../context/AuthContext';
import { createIdempotencyKey } from '../../lib/idempotency';
import { riskResolveConflictMessage } from '../../lib/riskFeedback';
import {
  RESOLUTION_NOTE_MAX_LENGTH,
  RESOLUTION_NOTE_MIN_LENGTH,
  RISK_CASE_RESOLUTIONS,
  RISK_CASE_RESOLUTION_LABEL,
  errorMessage,
  resolutionAppliesTo,
  type ResolveRiskCaseResult,
  type RiskCaseResolution,
  type RiskSubjectKind,
} from '../../api';

/**
 * Decisão de UM caso do antifraude (§A6) — resolução + nota (10 a 500 caracteres) + `expectedVersion`
 * (concorrência otimista). Mesmo molde de `BlockPassengerDialog`: SEM senha/código (decisão de caso,
 * não de configuração — não é step-up). Só mostra as resoluções que servem ao tipo do sujeito
 * (`blocked` só passageiro, `suspended` só motorista, §A6) — as demais nem aparecem, para não convidar
 * a uma escolha que o servidor vai recusar de qualquer forma.
 *
 * `suspended` continua visível para motorista mesmo quando o papel é `operacao`, mas DESABILITADA com
 * o motivo explícito: o gatilho `drivers_suspender_role` (0051) só aceita `suspended_by` de
 * `dono`/`revisor_documentos` — `operacao` tem acesso a esta tela, mas nunca a este efeito. Reportar
 * isto como um 403 cru depois do clique seria pior do que explicar antes.
 */
export function ResolveRiskCaseDialog({
  caseId,
  subjectKind,
  expectedVersion,
  onResolved,
  onForbidden,
  onConflict,
  onClose,
}: {
  readonly caseId: string;
  readonly subjectKind: RiskSubjectKind;
  readonly expectedVersion: number;
  readonly onResolved: (result: ResolveRiskCaseResult) => void;
  /** 403 por papel: o acesso à tela em si caiu (ex. sessão trocou de papel). */
  readonly onForbidden: () => void;
  /** 409 `case_already_resolved`/`case_conflict`: outra aba decidiu primeiro — quem chama recarrega o detalhe em segundo plano. */
  readonly onConflict: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const { admin } = useAuth();
  const titleId = useId();
  const noteId = useId();
  const hintId = useId();
  const fieldErrorId = useId();
  const [idempotencyKey] = useState(createIdempotencyKey);
  const applicable = RISK_CASE_RESOLUTIONS.filter((resolution) => resolutionAppliesTo(resolution, subjectKind));
  const [resolution, setResolution] = useState<RiskCaseResolution>(applicable[0] ?? 'dismissed');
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

  // Só `dono` consegue `suspended` por esta tela (ver cabeçalho) — `operacao` vê a opção DESABILITADA, e
  // por isso nunca consegue marcá-la: o aviso não pode depender de `resolution === 'suspended'` (um rádio
  // desabilitado nunca entra nesse estado por clique do usuário), senão a explicação nunca apareceria.
  const suspendDisabledByRole = applicable.includes('suspended') && admin?.role !== 'dono';
  const trimmed = note.trim();
  const canSubmit =
    trimmed.length >= RESOLUTION_NOTE_MIN_LENGTH &&
    trimmed.length <= RESOLUTION_NOTE_MAX_LENGTH &&
    !pending &&
    !(resolution === 'suspended' && admin?.role !== 'dono');

  async function handleConfirm() {
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    setFieldError(null);
    const result = await api.risk.resolveCase(caseId, { resolution, note: trimmed, expectedVersion }, idempotencyKey);
    setPending(false);
    if (result.ok) {
      onResolved(result.data);
      return;
    }
    if (result.error.kind === 'forbidden') {
      onForbidden();
      return;
    }
    if (result.error.kind === 'validation' && result.error.fields['note'] !== undefined) {
      setFieldError(result.error.fields['note'] || `Informe a nota (${RESOLUTION_NOTE_MIN_LENGTH} a ${RESOLUTION_NOTE_MAX_LENGTH} caracteres).`);
      setErrorTick((tick) => tick + 1);
      return;
    }
    const conflictMessage = riskResolveConflictMessage(result.error);
    if (conflictMessage) {
      setError(conflictMessage);
      onConflict();
    } else {
      setError(errorMessage(result.error));
    }
    setErrorTick((tick) => tick + 1);
  }

  const describedBy = fieldError ? `${hintId} ${fieldErrorId}` : hintId;

  return (
    <Dialog
      titleId={titleId}
      title="Resolver caso"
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
            {pending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <Gavel className="h-4 w-4" aria-hidden="true" />}
            {pending ? 'Resolvendo…' : 'Confirmar resolução'}
          </button>
        </div>
      }
    >
      <fieldset>
        <legend className="mb-1.5 text-caption font-semibold uppercase tracking-wide text-text-muted">Resolução</legend>
        <div className="flex flex-col gap-2">
          {applicable.map((candidate) => {
            const disabled = pending || (candidate === 'suspended' && admin?.role !== 'dono');
            return (
              <label
                key={candidate}
                className={`flex min-h-11 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-small ${
                  resolution === candidate ? 'border-cta-pressed/50 bg-cta/5' : 'border-border-control'
                } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
              >
                <input
                  type="radio"
                  name="risk-case-resolution"
                  value={candidate}
                  checked={resolution === candidate}
                  disabled={disabled}
                  onChange={() => setResolution(candidate)}
                  className="h-4 w-4 accent-cta"
                />
                <span className="font-semibold text-text">{RISK_CASE_RESOLUTION_LABEL[candidate]}</span>
              </label>
            );
          })}
        </div>
        {suspendDisabledByRole && (
          <p className="mt-2 rounded-xl border border-border bg-elevated px-3 py-2.5 text-caption text-text-secondary">
            Só o <strong className="font-semibold text-text">dono</strong> suspende motorista por aqui — quem é da operação decide os
            demais casos, mas não este efeito. (O revisor de documentos também pode suspender, mas pela fila de
            documentos: esta tela não é dele.)
          </p>
        )}
      </fieldset>

      <div className="mt-4">
        <label htmlFor={noteId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
          Nota da decisão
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
          placeholder="Ex.: sinais confirmados por áudio da corrida; cliente orientado por e-mail."
          className="w-full rounded-xl border border-border-control bg-screen px-3 py-2.5 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info aria-invalid:border-danger"
        />
        <p id={hintId} className="mt-1.5 text-caption text-text-muted">
          Obrigatória, de {RESOLUTION_NOTE_MIN_LENGTH} a {RESOLUTION_NOTE_MAX_LENGTH} caracteres — também é o motivo registrado se a resolução bloquear ou suspender.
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
