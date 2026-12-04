import { useEffect, useId, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { createIdempotencyKey } from '../../lib/idempotency';
import { privacyCorrectionConflictMessage } from '../../lib/privacyFeedback';
import { errorMessage, type CorrectPrivacySubjectResult } from '../../api';

const FULL_NAME_MAX = 120;

/**
 * Corrigir nome/telefone da CONTA vinculada (fase L3, §B7) — só chega aqui quando sujeito é `account`,
 * identidade já está `verified` e o papel é `dono` (`canExecutePrivacyRequest`): a página só abre este
 * diálogo com as três condições atendidas, mas o servidor confere tudo de novo (403/409 tratados aqui
 * do mesmo jeito, sem confiar no que a tela já checou).
 *
 * Nome: ausente = não muda (campo em branco não é enviado). Telefone: ausente = não muda; a caixa
 * "Remover telefone" manda `phone: null` (o contrato aceita `null` OU `""` para limpar) e desliga o
 * campo de texto, para não ter os dois jeitos de "limpar" ao mesmo tempo. Pelo menos um dos dois campos
 * precisa ter uma mudança — senão não há o que mandar (`400 invalid_body`, nunca alcançado pelo botão).
 */
export function CorrectSubjectDialog({
  requestId,
  onCorrected,
  onForbidden,
  onConflict,
  onClose,
}: {
  readonly requestId: string;
  readonly onCorrected: (result: CorrectPrivacySubjectResult) => void;
  /** 403: o papel perdeu a permissão de executar (ex.: sessão deixou de ser `dono` no meio da visita). */
  readonly onForbidden: () => void;
  /** 409 (pedido encerrado, sem vínculo, identidade não verificada, tipo não aplicável): quem chama recarrega o detalhe. */
  readonly onConflict: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const nameId = useId();
  const phoneId = useId();
  const [idempotencyKey] = useState(createIdempotencyKey);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [removePhone, setRemovePhone] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (errorTick > 0) errorRef.current?.focus();
  }, [errorTick]);

  const trimmedName = fullName.trim();
  const trimmedPhone = phone.trim();
  const nameChanged = trimmedName.length > 0;
  const phoneChanged = removePhone || trimmedPhone.length > 0;
  const nameValid = !nameChanged || trimmedName.length <= FULL_NAME_MAX;
  const canSubmit = (nameChanged || phoneChanged) && nameValid && !pending;

  async function handleConfirm() {
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    const result = await api.privacy.correctSubject(
      requestId,
      {
        ...(nameChanged ? { fullName: trimmedName } : {}),
        ...(removePhone ? { phone: null } : phoneChanged ? { phone: trimmedPhone } : {}),
      },
      idempotencyKey,
    );
    setPending(false);
    if (result.ok) {
      onCorrected(result.data);
      return;
    }
    if (result.error.kind === 'forbidden') {
      onForbidden();
      return;
    }
    const conflictMessage = privacyCorrectionConflictMessage(result.error);
    if (conflictMessage) {
      setError(conflictMessage);
      onConflict();
    } else {
      setError(errorMessage(result.error));
    }
    setErrorTick((tick) => tick + 1);
  }

  return (
    <Dialog
      titleId={titleId}
      title="Corrigir nome e telefone"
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
            {pending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />}
            {pending ? 'Corrigindo…' : 'Confirmar correção'}
          </button>
        </div>
      }
    >
      <p className="text-small text-text-secondary">
        Corrige nome e/ou telefone da conta vinculada a este pedido. Deixe um campo em branco para não mudar aquele dado.
      </p>

      <div className="mt-4">
        <label htmlFor={nameId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
          Nome completo
        </label>
        <input
          id={nameId}
          type="text"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          maxLength={FULL_NAME_MAX}
          disabled={pending}
          placeholder="Deixe em branco para não alterar"
          className="h-12 w-full rounded-xl border border-border-control bg-input px-3 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
        />
      </div>

      <div className="mt-4">
        <label htmlFor={phoneId} className="mb-1.5 block text-caption font-semibold uppercase tracking-wide text-text-muted">
          Telefone
        </label>
        <input
          id={phoneId}
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          disabled={pending || removePhone}
          placeholder="Deixe em branco para não alterar"
          className="h-12 w-full rounded-xl border border-border-control bg-input px-3 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
        />
        <label className="mt-2 flex min-h-9 w-fit cursor-pointer items-center gap-2 text-small text-text-secondary">
          <input
            type="checkbox"
            checked={removePhone}
            disabled={pending}
            onChange={(e) => {
              setRemovePhone(e.target.checked);
              if (e.target.checked) setPhone('');
            }}
            className="h-4 w-4 accent-cta"
          />
          Remover o telefone (deixar sem telefone cadastrado)
        </label>
      </div>

      {error && (
        <p ref={errorRef} tabIndex={-1} role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text outline-none">
          {error}
        </p>
      )}
    </Dialog>
  );
}
