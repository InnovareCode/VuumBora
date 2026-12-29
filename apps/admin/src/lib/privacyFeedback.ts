import type { ApiError } from '../api';

/**
 * Traduz os conflitos (409) de vincular sujeito e verificar identidade na fila LGPD (§B6/§B5) com o
 * TEXTO exato do catálogo (`ADMIN_PRIVACY_ERRORS`) — a tela nunca inventa uma frase diferente da que o
 * contrato já decidiu. `null` = não é um conflito desta família; quem chama deixa o fluxo padrão
 * (`errorMessage`) tratar. Mesmo molde de `riskFeedback.ts`.
 */
export function privacyConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'request_closed':
      return 'Este pedido já foi encerrado.';
    case 'request_conflict':
      return 'Outra pessoa já alterou este pedido. Recarregue e tente novamente.';
    case 'subject_not_linked':
      return 'Vincule o pedido a um sujeito antes de verificar a identidade.';
    case 'type_not_applicable':
      return 'Este método de verificação não se aplica a este tipo de sujeito.';
    default:
      return null;
  }
}

/** Ligar o pedido de revisão ao caso do antifraude (fase L7, art. 20). */
export function privacyRiskCaseConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'request_closed':
      return 'Este pedido já foi encerrado.';
    case 'request_conflict':
      return 'Outra pessoa já alterou este pedido. Recarregue e tente novamente.';
    case 'request_type_not_applicable':
      return 'Este vínculo só vale para pedidos de revisão de decisão automatizada (art. 20).';
    case 'subject_mismatch':
      return 'Este caso é de outra conta. O pedido só pode ser ligado a um caso do próprio titular.';
    case 'risk_case_already_linked':
      return 'Este pedido já está vinculado a outro caso de risco.';
    default:
      return null;
  }
}

/**
 * Mesmo molde de `privacyConflictMessage`, mas para corrigir nome/telefone (fase L3, §B7) — o
 * `type_not_applicable`/`subject_not_linked` têm causa real diferente aqui (correção exige CONTA e
 * identidade verificada, não é sobre método de verificação), então o texto não pode ser o mesmo.
 */
export function privacyCorrectionConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'request_closed':
      return 'Este pedido já foi encerrado.';
    case 'subject_not_linked':
      return 'Vincule o pedido a um sujeito antes de corrigir os dados.';
    case 'identity_not_verified':
      return 'Verifique a identidade do titular antes de corrigir os dados.';
    case 'type_not_applicable':
      return 'Correção de dados só vale para sujeito com conta — não para candidatura de motorista nem lista de espera.';
    default:
      return null;
  }
}

/**
 * Mesmo molde de `privacyCorrectionConflictMessage`, mas para enviar o pacote de dados (fase L2, §B?,
 * `fulfilExport`) — exige identidade verificada, mas NÃO exige sujeito tipo `account` (diferente da
 * correção, que só vale para conta).
 */
export function privacyExportConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'request_closed':
      return 'Este pedido já foi encerrado.';
    case 'subject_not_linked':
      return 'Vincule o pedido a um titular antes de enviar o pacote de dados.';
    case 'identity_not_verified':
      return 'Verifique a identidade do titular antes de enviar o pacote de dados.';
    default:
      return null;
  }
}

/**
 * Mesmo molde de `privacyExportConflictMessage`, mas para eliminar o sujeito vinculado (fase L4,
 * IRREVERSÍVEL). `active_trip`/`driver_already_linked`/`idempotency_key_reused` só existem nesta rota
 * (LG2/LG3). `request_conflict` entra por cautela: a chave gerada nova a cada abertura do diálogo evita
 * que ela mesma apareça, mas outro admin pode ter revinculado o pedido no meio do caminho.
 */
export function privacyDeletionConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'request_closed':
      return 'Este pedido já foi encerrado.';
    case 'request_conflict':
      return 'Outra pessoa já alterou este pedido. Recarregue e tente novamente.';
    case 'subject_not_linked':
      return 'Vincule o pedido a um titular antes de eliminar o dado.';
    case 'identity_not_verified':
      return 'Verifique a identidade do titular antes de eliminar o dado.';
    case 'active_trip':
      return 'O titular tem uma corrida em andamento. A exclusão só pode ser executada depois que ela terminar.';
    case 'driver_already_linked':
      return 'Esta candidatura já está vinculada a uma conta de motorista. Exclua a CONTA, não a candidatura.';
    case 'idempotency_key_reused':
      return 'Esta eliminação já foi executada com outro conteúdo. Recarregue a página antes de tentar de novo.';
    default:
      return null;
  }
}
