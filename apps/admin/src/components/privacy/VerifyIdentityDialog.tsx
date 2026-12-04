import { useId, useState } from 'react';
import { Mail, ShieldCheck } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { useAuth } from '../../context/AuthContext';
import { privacyConflictMessage } from '../../lib/privacyFeedback';
import { errorMessage, type ConcretePrivacySubjectKind, type PrivacyRequestDetail } from '../../api';

const NOTE_MAX = 500;
type Method = 'email_code' | 'manual';

/**
 * Verificar a identidade do titular já vinculado (§B5): código enviado ao e-mail da CONTA, ou manual
 * (nota obrigatória, só `dono`) — para candidatura/lista de espera (sem conta, sem e-mail de app para
 * mandar código) só a manual existe. Um diálogo só com os dois caminhos, porque os dois terminam na
 * MESMA chamada (`confirmIdentity`) e no mesmo resultado (o pedido com `identityStatus` atualizado).
 */
export function VerifyIdentityDialog({
  requestId,
  subjectKind,
  expectedVersion,
  onVerified,
  onForbidden,
  onConflict,
  onClose,
}: {
  readonly requestId: string;
  readonly subjectKind: ConcretePrivacySubjectKind;
  readonly expectedVersion: number;
  readonly onVerified: (detail: PrivacyRequestDetail) => void;
  readonly onForbidden: () => void;
  readonly onConflict: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const { admin } = useAuth();
  const titleId = useId();
  const codeId = useId();
  const noteId = useId();
  const isDono = admin?.role === 'dono';
  const methods: Method[] = [...(subjectKind === 'account' ? (['email_code'] as const) : []), ...(isDono ? (['manual'] as const) : [])];
  const [method, setMethod] = useState<Method | null>(methods[0] ?? null);

  // --- código por e-mail ---
  const [codeSent, setCodeSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState('');
  const [confirmingCode, setConfirmingCode] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);

  // --- manual ---
  const [note, setNote] = useState('');
  const [confirmingManual, setConfirmingManual] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  const pending = sending || confirmingCode || confirmingManual;

  function handleResultError(error: Parameters<typeof errorMessage>[0]): string {
    if (error.kind === 'forbidden') {
      onForbidden();
      return '';
    }
    const conflictMessage = privacyConflictMessage(error);
    if (conflictMessage) {
      onConflict();
      return conflictMessage;
    }
    return errorMessage(error);
  }

  async function handleSendCode() {
    if (pending) return;
    setSending(true);
    setCodeError(null);
    const outcome = await api.privacy.sendIdentityCode(requestId);
    setSending(false);
    if (!outcome.ok) {
      setCodeError(handleResultError(outcome.error));
      return;
    }
    setCodeSent(true);
    setAttemptsLeft(null);
    setCode('');
  }

  async function handleConfirmCode() {
    if (!/^\d{6}$/.test(code) || pending) return;
    setConfirmingCode(true);
    setCodeError(null);
    const outcome = await api.privacy.confirmIdentity(requestId, { code, expectedVersion });
    setConfirmingCode(false);
    if (outcome.ok) {
      onVerified(outcome.data);
      return;
    }
    if (outcome.error.kind === 'privacy_identity_invalid_code') {
      setAttemptsLeft(outcome.error.attemptsLeft);
      setCode('');
      setCodeError(errorMessage(outcome.error));
      return;
    }
    if (outcome.error.kind === 'privacy_identity_code_expired' || outcome.error.kind === 'privacy_identity_code_locked') {
      setCodeSent(false);
      setCode('');
      setAttemptsLeft(null);
      setCodeError(errorMessage(outcome.error));
      return;
    }
    setCodeError(handleResultError(outcome.error));
  }

  async function handleConfirmManual() {
    const trimmed = note.trim();
    if (trimmed.length < 1 || trimmed.length > NOTE_MAX || pending) return;
    setConfirmingManual(true);
    setManualError(null);
    const outcome = await api.privacy.confirmIdentity(requestId, { method: 'manual', note: trimmed, expectedVersion });
    setConfirmingManual(false);
    if (outcome.ok) {
      onVerified(outcome.data);
      return;
    }
    setManualError(handleResultError(outcome.error));
  }

  if (!method) {
    return (
      <Dialog titleId={titleId} title="Verificar identidade" onClose={onClose}>
        <p className="rounded-xl border border-border bg-elevated px-3 py-2.5 text-small text-text-secondary">
          Este pedido está vinculado a uma candidatura ou inscrição sem conta — só o <strong className="font-semibold text-text">dono</strong> pode
          registrar a verificação manual deste tipo de vínculo.
        </p>
      </Dialog>
    );
  }

  return (
    <Dialog titleId={titleId} title="Verificar identidade" onClose={onClose} busy={pending}>
      {methods.length > 1 && (
        <div className="mb-4 flex gap-2" role="tablist" aria-label="Método de verificação">
          {methods.map((candidate) => (
            <button
              key={candidate}
              type="button"
              role="tab"
              aria-selected={method === candidate}
              disabled={pending}
              onClick={() => setMethod(candidate)}
              className={`flex min-h-11 items-center gap-2 rounded-pill px-4 py-2 text-small font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60 ${
                method === candidate ? 'bg-cta text-on-cta' : 'bg-elevated text-text-secondary hover:text-text'
              }`}
            >
              {candidate === 'email_code' ? <Mail className="h-4 w-4" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
              {candidate === 'email_code' ? 'Código por e-mail' : 'Verificação manual'}
            </button>
          ))}
        </div>
      )}

      {method === 'email_code' ? (
        <div>
          {!codeSent ? (
            <>
              <p className="text-small text-text-secondary">Manda um código de 6 dígitos para o e-mail da conta vinculada. Vale por alguns minutos, até 3 envios por dia para este pedido.</p>
              <button
                type="button"
                onClick={() => void handleSendCode()}
                disabled={pending}
                className="mt-4 flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
              >
                {sending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <Mail className="h-4 w-4" aria-hidden="true" />}
                {sending ? 'Enviando…' : 'Enviar código'}
              </button>
            </>
          ) : (
            <>
              <p className="text-small text-text-secondary">Código enviado. Peça para a pessoa informar os 6 dígitos que recebeu por e-mail.</p>
              <label htmlFor={codeId} className="mb-1.5 mt-4 block text-caption font-semibold uppercase tracking-wide text-text-muted">
                Código recebido
              </label>
              <input
                id={codeId}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                disabled={pending}
                placeholder="000000"
                className="h-12 w-full rounded-xl border border-border-control bg-input px-3 text-center font-mono text-title tracking-[0.3em] text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
              />
              {attemptsLeft !== null && (
                <p className="mt-1.5 text-caption text-text-muted">
                  Restam {attemptsLeft} tentativa{attemptsLeft === 1 ? '' : 's'}.
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void handleConfirmCode()}
                  aria-disabled={!/^\d{6}$/.test(code) || pending}
                  className="flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                >
                  {confirmingCode ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                  {confirmingCode ? 'Confirmando…' : 'Confirmar código'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSendCode()}
                  disabled={pending}
                  className="min-h-11 rounded-pill px-4 py-2.5 text-small font-bold text-text-secondary outline-none transition-colors hover:text-text focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Enviar outro código
                </button>
              </div>
            </>
          )}
          {codeError && (
            <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
              {codeError}
            </p>
          )}
        </div>
      ) : (
        <div>
          <p className="text-small text-text-secondary">Registra que a identidade foi confirmada FORA do sistema (ex.: documento visto em chamada, atendimento presencial). Descreva como.</p>
          <label htmlFor={noteId} className="mb-1.5 mt-4 block text-caption font-semibold uppercase tracking-wide text-text-muted">
            Como a identidade foi confirmada
          </label>
          <textarea
            id={noteId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            disabled={pending}
            maxLength={NOTE_MAX}
            placeholder="Ex.: conferido CNH por videochamada em 04/12, nome e foto batem com o cadastro."
            className="w-full rounded-xl border border-border-control bg-input px-3 py-2.5 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          />
          <p className="mt-1.5 text-caption text-text-muted">{note.trim().length}/{NOTE_MAX}</p>
          <button
            type="button"
            onClick={() => void handleConfirmManual()}
            aria-disabled={note.trim().length < 1 || note.trim().length > NOTE_MAX || pending}
            className="mt-2 flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {confirmingManual ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
            {confirmingManual ? 'Registrando…' : 'Confirmar verificação manual'}
          </button>
          {manualError && (
            <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
              {manualError}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
