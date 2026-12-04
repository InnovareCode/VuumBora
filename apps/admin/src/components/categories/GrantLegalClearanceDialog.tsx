import { useState } from 'react';
import { useApi } from '../../context/ApiContext';
import type { AdminRideCategory, ApiError } from '../../api';
import { categoryRejectionMessage } from '../../lib/categoryFeedback';
import { InlineRejectionNotice } from './InlineRejectionNotice';
import { StepUpDialog } from '../security/StepUpDialog';

/**
 * Concede a liberação jurídica (D-08/D-09) — só `dono`, com reautenticação (mesmo `StepUpDialog` da
 * tela E-mail). DEFINITIVA: o servidor recusa conceder de novo depois de já concedida
 * (`legal_clearance_immutable`); por isso a lista só mostra este botão enquanto `legalClearedAt` é `null`.
 */
export function GrantLegalClearanceDialog({
  category,
  onClose,
  onGranted,
  onConflict,
}: {
  readonly category: AdminRideCategory;
  readonly onClose: () => void;
  readonly onGranted: (next: AdminRideCategory) => void;
  readonly onConflict: () => void;
}) {
  const api = useApi();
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

  return (
    <StepUpDialog
      title={`Conceder liberação jurídica — ${category.name}`}
      intro={
        <>
          Confirma que o parecer jurídico desta categoria (D-08/D-09) foi obtido? Esta ação é{' '}
          <strong className="font-bold text-text">definitiva</strong>: depois de concedida, não pode ser desfeita nem concedida de
          novo.
          {formError && <InlineRejectionNotice>{formError}</InlineRejectionNotice>}
        </>
      }
      submitLabel="Confirmar liberação"
      pendingLabel="Confirmando…"
      onClose={onClose}
      run={(stepUp) => api.category.save(category.slug, { grantLegalClearance: true, expectedConfigVersion: category.configVersion, stepUp })}
      onRejected={handleError}
      onDone={onGranted}
    />
  );
}
