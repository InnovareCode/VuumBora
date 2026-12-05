import { useRef, useState } from 'react';
import { StepUpDialog } from '../security/StepUpDialog';
import { InlineRejectionNotice } from '../categories/InlineRejectionNotice';
import { createIdempotencyKey } from '../../lib/idempotency';
import { useApi } from '../../context/ApiContext';
import { privacyExportConflictMessage } from '../../lib/privacyFeedback';
import type { ApiError, FulfilPrivacyExportResult } from '../../api';

/**
 * Enviar o pacote de dados do titular por e-mail (fase L2, pedido de ACESSO) — SEMPRE com step-up, só
 * `dono`. A resposta NUNCA traz o link nem o token (LG4/LG5): a tela só mostra que o e-mail saiu e até
 * quando o link vale (quem chama decide o texto exato, ver `onSent`). Mesmo molde de `PublishFareDialog`:
 * a chave de idempotência nasce UMA vez e sobrevive a um retry dentro da mesma tentativa.
 */
export function SendExportDialog({
  requestId,
  onClose,
  onSent,
  onForbidden,
  onConflict,
}: {
  readonly requestId: string;
  readonly onClose: () => void;
  readonly onSent: (result: FulfilPrivacyExportResult) => void;
  /** 403 por papel: o acesso à ação em si caiu (ex.: sessão deixou de ser `dono` no meio da visita). */
  readonly onForbidden: () => void;
  /** 409 (pedido encerrado, sem vínculo, identidade não verificada): quem chama recarrega o detalhe. */
  readonly onConflict: () => void;
}) {
  const api = useApi();
  const idempotencyKey = useRef(createIdempotencyKey()).current;
  const [formError, setFormError] = useState<string | null>(null);

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'forbidden') {
      onForbidden();
      return true;
    }
    const conflictMessage = privacyExportConflictMessage(error);
    if (conflictMessage) {
      setFormError(conflictMessage);
      onConflict();
      return true;
    }
    return false;
  }

  return (
    <StepUpDialog
      title="Enviar pacote de dados"
      intro={
        <>
          Vamos montar o pacote com os dados do titular e mandar por e-mail um link de uso único. O link
          nunca aparece aqui — só a confirmação de que o e-mail saiu e até quando ele vale.
          {formError && <InlineRejectionNotice>{formError}</InlineRejectionNotice>}
        </>
      }
      submitLabel="Confirmar e enviar"
      pendingLabel="Enviando…"
      onClose={onClose}
      run={(stepUp) => api.privacy.fulfilExport(requestId, { stepUp }, idempotencyKey)}
      onRejected={handleRejected}
      onDone={onSent}
    />
  );
}
