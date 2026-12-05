import type { ApiError } from '../api';

/**
 * Traduz os conflitos de `resolve` (fila de casos do antifraude, §A6) com o TEXTO exato do catálogo
 * (`ADMIN_RISK_ERRORS` em `@vuumbora/api-client/admin`) — a tela nunca inventa uma frase diferente da
 * que o contrato já decidiu. `null` = não é um conflito desta família; quem chama deixa o fluxo padrão
 * (`errorMessage`) tratar. Mesmo molde de `categoryFeedback.ts`.
 */
export function riskResolveConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'case_already_resolved':
      return 'Este caso já foi resolvido.';
    case 'case_conflict':
      return 'Outra pessoa já alterou este caso. Recarregue e tente novamente.';
    case 'resolution_not_applicable':
      return 'Esta resolução não se aplica ao tipo de sujeito deste caso.';
    default:
      return null;
  }
}

/**
 * Mesmo molde de `riskResolveConflictMessage`, mas para abrir caso à mão (`POST /risk/cases`), assumir
 * (`.../assign`) e liberar contenção isolada (`.../holds/:id/release`, §A6) — os três conflitos que não
 * passam por `resolve`. `case_already_open` NÃO traz o `caseId` do caso existente aqui (o mapeamento
 * genérico de 409 do cliente HTTP não carrega campos extras do corpo do erro — ver o comentário em
 * `risk.ts#openCase`); a mensagem só avisa, sem linkar.
 */
export function riskActionConflictMessage(error: ApiError): string | null {
  if (error.kind !== 'conflict') return null;
  switch (error.reason) {
    case 'case_already_open':
      return 'Já existe um caso não resolvido para este sujeito.';
    case 'case_already_resolved':
      return 'Este caso já foi resolvido.';
    case 'hold_already_released':
      return 'Esta contenção já foi liberada.';
    case 'idempotency_key_reused':
      return 'Esta chave já foi usada com outro conteúdo. Abra o diálogo de novo para tentar outra vez.';
    default:
      return null;
  }
}
