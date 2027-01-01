/**
 * Decide o que fazer com "online/offline" quando uma conta entra ou o app reabre (F06). Sem dependência nativa, para ser
 * testável fora do Metro: quem fala com servidor, GPS e fila é o `driverRideClient.ts`, por estes ganchos.
 *
 * - corrida atribuída → `resume` (o motorista só pode estar online; a captura e o ENVIO precisam voltar);
 * - sem corrida, mas o Android encerrou o app de quem estava no ar (oferta esperando resposta, ou online há poucos
 *   minutos e o servidor confirma) → `resumeOnline`;
 * - servidor respondeu "nenhuma corrida" → `alignOffline` (não há leitura de "estou online?", e ligar o GPS sem a
 *   pessoa pedir seria capturar posição sem intenção clara);
 * - falha que vale repetir (rede, servidor fora) → NÃO é "sem corrida": tenta de novo, nunca derruba o motorista;
 * - outra falha (conta sem cadastro, sessão morta) → não faz nada, o estado local já é offline.
 *
 * `begin()` marca uma intenção mais nova (ligar, desligar, sair da conta): resposta atrasada da anterior é descartada.
 */
import type { Result } from '@vuumbora/api-client';

export const RECONCILE_RETRY_MS = 5_000;

export interface OnlineReconcilerDeps<TTrip> {
  readonly currentTrip: () => Promise<Result<TTrip | null>>;
  readonly resume: (trip: TTrip) => void;
  readonly alignOffline: () => void;
  /** O app foi encerrado com o motorista no ar? Falha na leitura conta como "não". Ausente: nunca pergunta. */
  readonly wasInterrupted?: () => Promise<boolean>;
  readonly resumeOnline?: () => void;
  readonly schedule?: (run: () => void, delayMs: number) => void;
}

export interface OnlineReconciler {
  /** Registra uma intenção nova e devolve como saber se ela ainda é a última. */
  begin(): () => boolean;
  reconcile(): Promise<void>;
}

export function createOnlineReconciler<TTrip>(deps: OnlineReconcilerDeps<TTrip>): OnlineReconciler {
  const schedule = deps.schedule ?? ((run: () => void, delayMs: number) => void setTimeout(run, delayMs));
  let epoch = 0;

  function begin(): () => boolean {
    epoch += 1;
    const mine = epoch;
    return () => mine === epoch;
  }

  async function attempt(isCurrent: () => boolean): Promise<void> {
    const result = await deps.currentTrip();
    if (!isCurrent()) return;
    if (result.ok) {
      if (result.data) {
        deps.resume(result.data);
        return;
      }
      const interrupted = (await deps.wasInterrupted?.()) ?? false;
      if (!isCurrent()) return;
      if (interrupted && deps.resumeOnline) deps.resumeOnline();
      else deps.alignOffline();
      return;
    }
    const { kind } = result.error;
    if (kind === 'network' || kind === 'unavailable' || kind === 'rate_limited') {
      schedule(() => {
        if (isCurrent()) void attempt(isCurrent);
      }, RECONCILE_RETRY_MS);
    }
  }

  return { begin, reconcile: () => attempt(begin()) };
}
