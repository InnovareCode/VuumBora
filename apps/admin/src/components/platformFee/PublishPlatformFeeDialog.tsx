import { useRef, useState } from 'react';
import { StepUpDialog } from '../security/StepUpDialog';
import { InlineRejectionNotice } from '../categories/InlineRejectionNotice';
import { createIdempotencyKey } from '../../lib/idempotency';
import { useApi } from '../../context/ApiContext';
import type { ApiError, PlatformFeeRates, PlatformFeeVersion } from '../../api';

/**
 * Publicar comissão/cancelamento (F4) — SEMPRE com step-up, mesma régua da tarifa (G5, decisão 7:
 * "publicar preço é o gênero 'passa a cobrar'"). Mesma chave de idempotência nascida UMA vez por
 * tentativa — ver `PublishFareDialog`.
 */
export function PublishPlatformFeeDialog({
  note,
  rates,
  onClose,
  onPublished,
  onConflict,
}: {
  readonly note?: string | undefined;
  readonly rates: readonly PlatformFeeRates[];
  readonly onClose: () => void;
  readonly onPublished: (version: PlatformFeeVersion) => void;
  readonly onConflict: () => void;
}) {
  const api = useApi();
  const idempotencyKey = useRef(createIdempotencyKey()).current;
  const [formError, setFormError] = useState<string | null>(null);

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'conflict' && error.reason === 'idempotency_key_reused') {
      onConflict();
      return true;
    }
    if (error.kind === 'validation') {
      setFormError('Os valores digitados não são válidos. Confira a comissão e a taxa de cancelamento de cada categoria antes de publicar.');
      return true;
    }
    return false;
  }

  return (
    <StepUpDialog
      title="Publicar comissão"
      intro={
        <>
          Esta ação é <strong className="font-bold text-text">imutável</strong>: depois de publicada, esta versão nunca é editada — para
          corrigir, publique a versão seguinte. Nenhuma cotação já emitida muda de preço.
          {formError && <InlineRejectionNotice>{formError}</InlineRejectionNotice>}
        </>
      }
      submitLabel="Confirmar e publicar"
      pendingLabel="Publicando…"
      onClose={onClose}
      run={(stepUp) => api.platformFee.publish({ ...(note ? { note } : {}), rates, stepUp }, idempotencyKey)}
      onRejected={handleRejected}
      onDone={onPublished}
    />
  );
}
