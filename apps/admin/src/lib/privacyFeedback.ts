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
