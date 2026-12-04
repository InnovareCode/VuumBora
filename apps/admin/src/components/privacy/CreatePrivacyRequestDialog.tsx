import { useId, useState } from 'react';
import { Send } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { errorMessage, PRIVACY_REQUEST_TYPE_LABEL, PRIVACY_REQUEST_TYPES, type PrivacyRequestQueueItem, type PrivacyRequestType } from '../../api';

const DESCRIPTION_MAX = 2000;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function thirtyDaysAgoIso(): string {
  return new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Registrar pedido chegado por e-mail (§B1/§B7) — quem lê `contato@` registra o que recebeu, com a data
 * em que o e-mail CHEGOU (o prazo conta dali, não do dia do registro no painel). Fase L0: nenhum campo de
 * vínculo com conta/candidatura — `channel` e `subjectKind` o servidor já decide sozinho.
 */
export function CreatePrivacyRequestDialog({ onCreated, onClose }: { readonly onCreated: (item: PrivacyRequestQueueItem) => void; readonly onClose: () => void }) {
  const api = useApi();
  const titleId = useId();
  const typeId = useId();
  const emailId = useId();
  const receivedAtId = useId();
  const receivedAtHintId = useId();
  const descriptionId = useId();
  const descriptionHintId = useId();

  const [type, setType] = useState<PrivacyRequestType | ''>('');
  const [requesterEmail, setRequesterEmail] = useState('');
  const [receivedAt, setReceivedAt] = useState(todayIso());
  const [description, setDescription] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});

  const canSubmit = type !== '' && requesterEmail.trim().length > 0 && receivedAt.length > 0 && description.length <= DESCRIPTION_MAX && !pending;

  async function handleSubmit() {
    if (!canSubmit) return;
    setPending(true);
    setFormError(null);
    setFieldErrors({});
    const result = await api.privacy.create({
      type,
      requesterEmail: requesterEmail.trim(),
      receivedAt,
      ...(description.trim().length > 0 ? { description: description.trim() } : {}),
    });
    setPending(false);
    if (result.ok) {
      onCreated(result.data);
      return;
    }
    if (result.error.kind === 'validation') {
      setFieldErrors(result.error.fields);
      return;
    }
    setFormError(errorMessage(result.error));
  }

  return (
    <Dialog titleId={titleId} title="Registrar pedido recebido por e-mail" onClose={onClose} busy={pending}>
      <p className="text-small text-text-secondary">
        Para o pedido que chegou em <strong className="font-semibold text-text">contato@vuumbora.com.br</strong>. O
        prazo de resposta conta a partir da data em que o e-mail chegou, não de hoje.
      </p>

      <div className="mt-4 flex flex-col gap-4">
        <div>
          <label htmlFor={typeId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
            Tipo do pedido
          </label>
          <select
            id={typeId}
            value={type}
            onChange={(e) => setType(e.target.value as PrivacyRequestType)}
            disabled={pending}
            aria-invalid={fieldErrors['type'] ? true : undefined}
            className="h-12 w-full rounded-xl border border-border-control bg-input px-3 text-body text-text outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="" disabled>
              Selecione…
            </option>
            {PRIVACY_REQUEST_TYPES.map((candidate) => (
              <option key={candidate} value={candidate}>
                {PRIVACY_REQUEST_TYPE_LABEL[candidate]}
              </option>
            ))}
          </select>
          {fieldErrors['type'] && <p className="mt-1.5 text-caption text-danger">{fieldErrors['type']}</p>}
        </div>

        <div>
          <label htmlFor={emailId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
            E-mail de quem pediu
          </label>
          <input
            id={emailId}
            type="email"
            value={requesterEmail}
            onChange={(e) => setRequesterEmail(e.target.value)}
            disabled={pending}
            required
            aria-invalid={fieldErrors['requesterEmail'] ? true : undefined}
            placeholder="titular@exemplo.com"
            className="h-12 w-full rounded-xl border border-border-control bg-input px-3 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          />
          {fieldErrors['requesterEmail'] && <p className="mt-1.5 text-caption text-danger">{fieldErrors['requesterEmail']}</p>}
        </div>

        <div>
          <label htmlFor={receivedAtId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
            Data em que o e-mail chegou
          </label>
          <input
            id={receivedAtId}
            type="date"
            value={receivedAt}
            onChange={(e) => setReceivedAt(e.target.value)}
            disabled={pending}
            required
            min={thirtyDaysAgoIso()}
            max={todayIso()}
            aria-describedby={receivedAtHintId}
            aria-invalid={fieldErrors['receivedAt'] ? true : undefined}
            className="h-12 w-full rounded-xl border border-border-control bg-input px-3 text-body text-text outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          />
          <p id={receivedAtHintId} className="mt-1.5 text-caption text-text-muted">
            Não pode ser no futuro nem mais antiga que 30 dias.
          </p>
          {fieldErrors['receivedAt'] && <p className="mt-1.5 text-caption text-danger">{fieldErrors['receivedAt']}</p>}
        </div>

        <div>
          <label htmlFor={descriptionId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
            Anotação (opcional)
          </label>
          <textarea
            id={descriptionId}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            disabled={pending}
            maxLength={DESCRIPTION_MAX}
            aria-describedby={descriptionHintId}
            aria-invalid={fieldErrors['description'] ? true : undefined}
            placeholder="O que a pessoa escreveu, resumido — fica visível só no detalhe deste pedido."
            className="w-full rounded-xl border border-border-control bg-input px-3 py-2.5 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          />
          <p id={descriptionHintId} className="mt-1.5 text-caption text-text-muted">
            {description.length}/{DESCRIPTION_MAX}
          </p>
          {fieldErrors['description'] && <p className="mt-1.5 text-caption text-danger">{fieldErrors['description']}</p>}
        </div>
      </div>

      {formError && (
        <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
          {formError}
        </p>
      )}

      <div className="mt-6 flex justify-end gap-3">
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
          disabled={!canSubmit}
          className="flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
          {pending ? 'Registrando…' : 'Registrar pedido'}
        </button>
      </div>
    </Dialog>
  );
}
