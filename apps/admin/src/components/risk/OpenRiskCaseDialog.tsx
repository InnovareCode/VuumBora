import { useId, useState } from 'react';
import { Send } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { createIdempotencyKey } from '../../lib/idempotency';
import { riskActionConflictMessage } from '../../lib/riskFeedback';
import { RESOLUTION_NOTE_MAX_LENGTH, RESOLUTION_NOTE_MIN_LENGTH, errorMessage, type OpenRiskCaseResult } from '../../api';

/**
 * Abrir caso à mão (§A6) — para quando a suspeita vem de uma DENÚNCIA, não da varredura automática
 * (§A5). Diferente da fila LGPD (que busca o titular por e-mail), aqui o campo é o ID da CONTA mesmo —
 * esta fatia não tem busca própria; quem abre já copiou o identificador de outra tela do painel (ex.:
 * detalhe da conta ou do caso). `404 not_found` = esse id não existe; `409 case_already_open` = já tem
 * caso não resolvido para este sujeito (sem o id dele — ver `riskFeedback.ts#riskActionConflictMessage`).
 */
export function OpenRiskCaseDialog({ onOpened, onClose }: { readonly onOpened: (result: OpenRiskCaseResult) => void; readonly onClose: () => void }) {
  const api = useApi();
  const titleId = useId();
  const subjectId = useId();
  const noteId = useId();
  const noteHintId = useId();
  const [idempotencyKey] = useState(createIdempotencyKey);
  const [subjectAccountId, setSubjectAccountId] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const trimmedId = subjectAccountId.trim();
  const trimmedNote = note.trim();
  const canSubmit = trimmedId.length > 0 && trimmedNote.length >= RESOLUTION_NOTE_MIN_LENGTH && trimmedNote.length <= RESOLUTION_NOTE_MAX_LENGTH && !pending;

  async function handleSubmit() {
    if (!canSubmit) return;
    setPending(true);
    setFormError(null);
    setFieldError(null);
    const result = await api.risk.openCase({ subjectAccountId: trimmedId, note: trimmedNote }, idempotencyKey);
    setPending(false);
    if (result.ok) {
      onOpened(result.data);
      return;
    }
    if (result.error.kind === 'validation') {
      setFieldError(result.error.fields['note'] || 'Confira o id da conta e a nota.');
      return;
    }
    if (result.error.kind === 'not_found') {
      setFieldError('Não encontramos uma conta de passageiro ou motorista com este id.');
      return;
    }
    const conflictMessage = riskActionConflictMessage(result.error);
    setFormError(conflictMessage ?? errorMessage(result.error));
  }

  return (
    <Dialog
      titleId={titleId}
      title="Abrir caso à mão"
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
            onClick={() => void handleSubmit()}
            aria-disabled={!canSubmit}
            className="flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {pending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
            {pending ? 'Abrindo…' : 'Abrir caso'}
          </button>
        </div>
      }
    >
      <p className="text-small text-text-secondary">Para uma denúncia que chegou por outro canal — a varredura automática continua abrindo os demais casos sozinha.</p>

      <div className="mt-4 flex flex-col gap-4">
        <div>
          <label htmlFor={subjectId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
            Id da conta do sujeito
          </label>
          <input
            id={subjectId}
            type="text"
            value={subjectAccountId}
            onChange={(e) => {
              setSubjectAccountId(e.target.value);
              setFieldError(null);
            }}
            disabled={pending}
            required
            aria-invalid={fieldError ? true : undefined}
            placeholder="ex.: b1b1b1b1-0000-4000-8000-000000000001"
            className="h-12 w-full rounded-xl border border-border-control bg-input px-3 font-mono text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>

        <div>
          <label htmlFor={noteId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
            Nota da denúncia
          </label>
          <textarea
            id={noteId}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setFieldError(null);
            }}
            rows={3}
            disabled={pending}
            required
            maxLength={RESOLUTION_NOTE_MAX_LENGTH}
            aria-describedby={noteHintId}
            aria-invalid={fieldError ? true : undefined}
            placeholder="Ex.: passageiro relatou cobrança fora do app por mensagem direta."
            className="w-full rounded-xl border border-border-control bg-input px-3 py-2.5 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          />
          <p id={noteHintId} className="mt-1.5 text-caption text-text-muted">
            O CONTEXTO da denúncia, de {RESOLUTION_NOTE_MIN_LENGTH} a {RESOLUTION_NOTE_MAX_LENGTH} caracteres — a conduta decidida só entra ao resolver o caso.
          </p>
        </div>

        {fieldError && (
          <p role="alert" className="text-caption font-semibold text-danger">
            {fieldError}
          </p>
        )}
      </div>

      {formError && (
        <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
          {formError}
        </p>
      )}
    </Dialog>
  );
}
