import { useRef, useState } from 'react';
import { StepUpDialog } from '../security/StepUpDialog';
import { InlineRejectionNotice } from '../categories/InlineRejectionNotice';
import { createIdempotencyKey } from '../../lib/idempotency';
import { useApi } from '../../context/ApiContext';
import { privacyDeletionConflictMessage } from '../../lib/privacyFeedback';
import type { ApiError, ConcretePrivacySubjectKind, FulfilPrivacyDeletionResult } from '../../api';

/**
 * O que cada tipo de sujeito perde ao ser eliminado — a MESMA regra que já roda em produção, nunca
 * inventada aqui (fase L4, §B7/§B9, JU-13):
 *  - `account`: mesmo caminho de `/excluir-conta` no app (`identity.deleteAccount` →
 *    `deleteAccountRow`) — a conta é ANONIMIZADA, não apagada linha a linha; todas as sessões em todos
 *    os aparelhos são encerradas na hora; o titular perde o acesso ao histórico de viagens e aos dados
 *    salvos no app.
 *  - `driver_application`: mesmo caminho de `scripts/delete-driver-application.mjs` — apaga a linha
 *    inteira (nome, telefone, cidade, UF, elegibilidade, status).
 *  - `waitlist`: mesmo caminho de `scripts/delete-waitlist.mjs` — apaga a inscrição inteira.
 */
const SUBJECT_DESCRIPTION: Readonly<Record<ConcretePrivacySubjectKind, string>> = {
  account:
    'A conta vinculada a este pedido é anonimizada (não apagada linha a linha) e todas as sessões em todos os aparelhos dela são encerradas na hora. O titular perde o acesso ao histórico de viagens e aos dados salvos no app — a mesma coisa que aconteceria se ele mesmo excluísse a própria conta.',
  driver_application:
    'A candidatura de motorista vinculada a este pedido é apagada por completo: nome, telefone, cidade, UF, elegibilidade e status — a linha inteira.',
  waitlist: 'A inscrição na lista de espera vinculada a este pedido é apagada por completo.',
};

/**
 * Eliminar o sujeito vinculado ao pedido (fase L4, pedido de ELIMINAÇÃO) — SEMPRE com step-up, só
 * `dono`. IRREVERSÍVEL: não há como desfazer, e a tela nunca deixa escolher o QUE apagar (vem do
 * vínculo do pedido, `subjectKind`, igual ao servidor decide). Mesmo molde de `SendExportDialog`: a
 * chave de idempotência nasce UMA vez por abertura do diálogo (o componente desmonta ao fechar, então
 * reabrir gera uma chave nova — por isso `idempotency_key_reused` não deveria aparecer aqui).
 */
export function DeleteSubjectDialog({
  requestId,
  subjectKind,
  onClose,
  onDeleted,
  onForbidden,
  onConflict,
}: {
  readonly requestId: string;
  readonly subjectKind: ConcretePrivacySubjectKind;
  readonly onClose: () => void;
  readonly onDeleted: (result: FulfilPrivacyDeletionResult) => void;
  /** 403 por papel: o acesso à ação em si caiu (ex.: sessão deixou de ser `dono` no meio da visita). */
  readonly onForbidden: () => void;
  /** 409 (pedido encerrado, sem vínculo, identidade não verificada, corrida em andamento, candidatura já vinculada, chave reaproveitada): quem chama recarrega o detalhe. */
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
    const conflictMessage = privacyDeletionConflictMessage(error);
    if (conflictMessage) {
      setFormError(conflictMessage);
      onConflict();
      return true;
    }
    return false;
  }

  return (
    <StepUpDialog
      title="Eliminar dado do titular"
      danger
      intro={
        <>
          <strong className="font-bold text-danger">Isso é definitivo. Não há como desfazer.</strong> {SUBJECT_DESCRIPTION[subjectKind]}
          {formError && <InlineRejectionNotice>{formError}</InlineRejectionNotice>}
        </>
      }
      submitLabel="Eliminar definitivamente"
      pendingLabel="Eliminando…"
      onClose={onClose}
      run={(stepUp) => api.privacy.fulfilDeletion(requestId, { stepUp }, idempotencyKey)}
      onRejected={handleRejected}
      onDone={onDeleted}
    />
  );
}
