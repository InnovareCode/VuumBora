import { useId, useState } from 'react';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type AdminRideCategory, type ApiError } from '../../api';
import { categoryRejectionMessage } from '../../lib/categoryFeedback';
import { Dialog } from '../Dialog';
import { AuthAlert } from '../auth/AuthAlert';
import { StepUpDialog } from '../security/StepUpDialog';
import { InlineRejectionNotice } from './InlineRejectionNotice';

/**
 * Ligar ou desligar uma categoria — só `dono` abre este diálogo (a lista já esconde o botão para
 * `operacao`; o servidor é a proteção real). LIGAR exige reautenticação (senha + TOTP, mesmo fluxo da
 * tela E-mail, `StepUpDialog`); DESLIGAR não (contrato §3.2 — só o papel é checado, não o segredo).
 */
export function ToggleCategoryDialog({
  category,
  onClose,
  onToggled,
  onConflict,
}: {
  readonly category: AdminRideCategory;
  readonly onClose: () => void;
  readonly onToggled: (next: AdminRideCategory) => void;
  readonly onConflict: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function handleError(error: ApiError): boolean {
    if (error.kind === 'conflict' && error.reason === 'config_conflict') {
      onConflict();
      return true;
    }
    const message = categoryRejectionMessage(error);
    if (message) {
      setFormError(message);
      return true;
    }
    return false;
  }

  if (!category.isEnabled) {
    return (
      <StepUpDialog
        title={`Ligar — ${category.name}`}
        intro={
          <>
            {category.name} passa a aparecer e cotar para quem pedir corrida.{' '}
            {category.legalClearanceRequired && category.legalClearedAt === null && (
              <strong className="font-bold text-danger">
                Esta categoria exige liberação jurídica (D-08/D-09) — se ainda não foi concedida, o servidor vai recusar.
              </strong>
            )}
            {formError && <InlineRejectionNotice>{formError}</InlineRejectionNotice>}
          </>
        }
        submitLabel="Confirmar e ligar"
        pendingLabel="Ligando…"
        onClose={onClose}
        run={(stepUp) => api.category.save(category.slug, { isEnabled: true, expectedConfigVersion: category.configVersion, stepUp })}
        onRejected={handleError}
        onDone={onToggled}
      />
    );
  }

  async function handleDisable() {
    if (busy) return;
    setBusy(true);
    setFormError(null);
    const result = await api.category.save(category.slug, { isEnabled: false, expectedConfigVersion: category.configVersion });
    setBusy(false);
    if (result.ok) {
      onToggled(result.data);
      return;
    }
    setFormError(categoryRejectionMessage(result.error) ?? errorMessage(result.error));
  }

  return (
    <Dialog titleId={titleId} title={`Desligar — ${category.name}`} onClose={onClose} busy={busy}>
      <p className="text-small leading-relaxed text-text-secondary">
        <strong className="font-bold text-text">{category.name}</strong> deixa de aparecer e de cotar. Corridas já em andamento
        nesta categoria não são afetadas.
      </p>
      {formError && <AuthAlert kind="error" className="mt-4">{formError}</AuthAlert>}
      <div className="mt-4 flex flex-col gap-2 pt-1 sm:flex-row-reverse">
        <button
          type="button"
          onClick={handleDisable}
          aria-disabled={busy}
          className="flex h-11 items-center justify-center rounded-xl bg-danger-fill text-small font-bold text-white outline-none transition-colors hover:brightness-110 focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 sm:flex-1"
        >
          {busy ? 'Desligando…' : 'Desligar'}
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="flex h-11 items-center justify-center rounded-xl border border-border-control text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info disabled:opacity-60 sm:flex-1"
        >
          Cancelar
        </button>
      </div>
    </Dialog>
  );
}
