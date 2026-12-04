import { useRef, useState } from 'react';
import { StepUpDialog } from '../security/StepUpDialog';
import { InlineRejectionNotice } from '../categories/InlineRejectionNotice';
import { createIdempotencyKey } from '../../lib/idempotency';
import { useApi } from '../../context/ApiContext';
import type { ApiError, FareTableDraft, FareTableVersion } from '../../api';

/**
 * Publicar tarifa (G5) — SEMPRE com step-up (decisão 7: "publicar preço é o gênero 'passa a cobrar'").
 * A chave de idempotência nasce UMA vez quando o diálogo abre e sobrevive a um retry dentro da mesma
 * tentativa (mesma regra de `lib/idempotency.ts`): reautenticar de novo depois de um erro de rede não
 * publica duas vezes.
 */
export function PublishFareDialog({
  draft,
  onClose,
  onPublished,
  onConflict,
}: {
  readonly draft: FareTableDraft;
  readonly onClose: () => void;
  readonly onPublished: (version: FareTableVersion) => void;
  readonly onConflict: () => void;
}) {
  const api = useApi();
  const idempotencyKey = useRef(createIdempotencyKey()).current;
  const [formError, setFormError] = useState<string | null>(null);

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'conflict' && error.reason === 'idempotency_key_reused') {
      // Não deveria acontecer (a chave é só desta tentativa) — trata como colisão e pede para recomeçar.
      onConflict();
      return true;
    }
    if (error.kind === 'validation') {
      setFormError('Os valores digitados não são válidos. Confira as quatro tarifas de cada categoria antes de publicar.');
      return true;
    }
    return false;
  }

  return (
    <StepUpDialog
      title="Publicar tarifa"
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
      run={(stepUp) => api.fare.publish({ draft, stepUp }, idempotencyKey)}
      onRejected={handleRejected}
      onDone={onPublished}
    />
  );
}
