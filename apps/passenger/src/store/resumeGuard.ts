/**
 * Guarda pura de `resumeActiveTrip` (`useRideRequestStore.ts`, M5 §9/fatia C9): só vale reabrir
 * uma corrida pela `current()` a partir do RASCUNHO — nunca pisa numa corrida local já em
 * andamento (pedido em voo, busca, corrida atribuída, em progresso...). Extraída pra testar sem
 * montar a store/mock reais (só import de TIPO, apagado em tempo de execução — mesmo padrão de
 * `quoteSelection.ts`, que existe pelo mesmo motivo): o teste mora em `test/resumeGuard.test.mjs`.
 *
 * `resumeActiveTrip` chama ISTO duas vezes: antes de perguntar ao mock (`current()`, que é
 * assíncrono) e DE NOVO depois que a resposta volta. A fase pode ter mudado enquanto a chamada ia
 * e voltava (corrida de microtask — achado da Íris no `?devPhase=` deste mesmo arquivo, mesma
 * família); a SEGUNDA chamada é o que impede uma resposta tardia de sobrescrever um pedido que já
 * avançou.
 */
import type { PassengerTripPhase } from '@vuumbora/domain/passenger';

export function canResumeActiveTrip(phase: PassengerTripPhase): boolean {
  return phase === 'draft';
}
