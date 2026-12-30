/**
 * Texto do pedido que o SERVIDOR recusou (`POST /v1/trips`), para a P07 não dizer "nenhum motorista disponível" quando
 * ninguém chegou a ser procurado. Ramifica no `code` do contrato, nunca na `message` do servidor.
 */
import type { ApiError } from '@vuumbora/api-client';

export interface RequestProblemView {
  readonly title: string;
  readonly description: string;
  /** Cotar e pedir de novo. Ausente quando repetir não adianta: só "Voltar ao início". */
  readonly retryLabel?: string;
  /** Rótulo do voltar; a Home reabre sozinha a corrida que já existir. */
  readonly homeLabel: string;
}

const HOME = 'Voltar ao início';

export function describeRequestProblem(error: ApiError): RequestProblemView {
  const code = error.code ?? (error.kind === 'conflict' ? error.reason : undefined);
  switch (code) {
    case 'active_trip_exists':
      return { title: 'Você já tem uma corrida em andamento.', description: 'Só dá para pedir outra depois que ela terminar.', homeLabel: 'Ver minha corrida' };
    case 'quote_expired':
      return { title: 'O preço venceu.', description: 'Nada foi pedido. Confira o preço novo e peça de novo.', retryLabel: 'Ver preço novo', homeLabel: HOME };
    case 'category_unavailable':
      return { title: 'Essa categoria não está mais disponível.', description: 'Nada foi pedido. Escolha outra para continuar.', retryLabel: 'Escolher outra categoria', homeLabel: HOME };
    case 'trips_not_available':
      return { title: 'Ainda não estamos operando.', description: 'As corridas da VuumBora ainda não começaram. Nada foi pedido.', homeLabel: HOME };
  }
  if (error.kind === 'network') {
    return { title: 'Sem conexão para confirmar o pedido.', description: 'Confira sua internet. Se o pedido tiver chegado, ele aparece ao voltar ao início.', homeLabel: HOME };
  }
  return { title: 'Não conseguimos fazer o pedido.', description: 'Tente de novo em instantes.', retryLabel: 'Tentar de novo', homeLabel: HOME };
}
