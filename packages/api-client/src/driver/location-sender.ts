/**
 * Enviador de posição do motorista com FILA PERSISTENTE (M5, fatia C7 — `docs/plano-m5.md` §5/N13: "a
 * posição sobe por HTTP em lote... funciona igual em primeiro e segundo plano e sobrevive a queda de
 * rede sem buraco na trilha"). Quem lê o GPS (tarefa nativa, fora deste pacote) chama só `enqueue()`; este
 * módulo decide QUANDO e QUANTO mandar, sobrevive a reinício do app (persiste no mesmo tipo de
 * armazenamento da sessão, `SessionStoragePort`) e nunca lança — uma falha de disco ou de rede aqui não
 * pode derrubar a captura de posição.
 *
 * Mesmo padrão de fila do `B-8c` (`identity/session-manager.ts::queueRevocation`/
 * `flushPendingRevocations`): leitura-modificação-gravação SEMPRE dentro de uma fila de escrita única (a
 * ordem de gravação é a ordem de chamada) e um único `flush` em voo por vez (chamadas concorrentes esperam
 * o MESMO envio, nunca disparam dois lotes ao mesmo tempo).
 *
 * - **Nunca perde um fix por reinício do app**: todo `enqueue()` grava no armazenamento antes do próximo
 *   `flush` (best effort — falha de disco é reportada, nunca lançada).
 * - **Teto de fila** (`maxQueueLength`, padrão 600 = 10 lotes do servidor): cheia, descarta os MAIS
 *   ANTIGOS — um rastro de horas atrás vale menos que continuar capturando agora.
 * - **Lote** (`maxBatchSize`, padrão 60 — mesmo teto do servidor, `dispatch/location-route.ts`).
 * - **Retém no fio de erro TRANSITÓRIO** (`network`/`unavailable`/`rate_limited`/`unknown`): o lote
 *   continua na fila, tentado de novo no próximo `flush`. Erro DEFINITIVO (`unauthorized`/`forbidden`/
 *   `validation`/`not_found`/`conflict`) descarta o lote: repetir não ajudaria (sessão morta ou corpo que
 *   o servidor nunca vai aceitar) e prender a fila para sempre nesse lote impediria qualquer fix novo de
 *   sair.
 */
import type { Result } from '../index';
import type { SessionStoragePort } from '../identity/session-storage';
import type { LocationFix } from './types';

export interface LocationSenderOptions {
  /** Normalmente `DriverLocationPort.sendLocations` (mock ou `http`) — este módulo não fala com a rede sozinho. */
  readonly send: (fixes: readonly LocationFix[]) => Promise<Result<void>>;
  readonly storage: SessionStoragePort;
  readonly storageKey?: string;
  readonly maxBatchSize?: number;
  readonly maxQueueLength?: number;
  readonly flushIntervalMs?: number;
  readonly now?: () => number;
  /** Observabilidade — nunca recebe o conteúdo do fix (localização é dado pessoal), só a contagem. */
  readonly onDropped?: (count: number, reason: 'queue_full' | 'rejected') => void;
  readonly onFlushError?: (error: unknown) => void;
}

export interface LocationSender {
  /** Sempre síncrono do ponto de vista de quem chama — nunca lança, nunca espera a rede. */
  enqueue(fix: LocationFix): void;
  /** Força um envio agora (ex.: o app foi para segundo plano). Chamadas concorrentes compartilham o mesmo envio. */
  flushNow(): Promise<void>;
  /**
   * Envia se o último envio já fez um ciclo (`flushIntervalMs`), senão não faz nada. Quem captura chama a cada leitura e
   * ESPERA: com o app fechado pelos recentes o Android congela os temporizadores do JavaScript, e só a tarefa de
   * localização acorda o app. Sem isto a posição parava de subir e o motorista sumia do despacho em ~50 s, "online".
   */
  flushIfDue(): Promise<void>;
  /** Liga o temporizador periódico (`flushIntervalMs`). Chamar de novo é inofensivo. */
  start(): void;
  stop(): void;
  /**
   * Apaga a fila (memória E disco) — SÓ ao sair da conta (rodada 2 do F06): sem isto, a trilha de GPS de
   * uma conta ainda na fila (ex.: o envio falhou e ficou retido) seria mandada sob o TOKEN da PRÓXIMA conta
   * que entrar no mesmo aparelho. Nunca usar para "ficar offline" normal — ali o certo é deixar a fila
   * tentar entregar o que já capturou (`stop()` + `flushNow()`).
   *
   * Seguro com um `flushNow()` em voo (a resposta dele é ignorada, nem apaga pontos enfileirados depois) e com a
   * leitura inicial do disco ainda em curso.
   */
  clear(): Promise<void>;
  /** Só para teste/diagnóstico — nunca usado para decidir o protocolo. */
  queueLength(): number;
}

const DEFAULT_STORAGE_KEY = 'vuumbora.driver.location_queue';
const DEFAULT_MAX_BATCH_SIZE = 60;
const DEFAULT_MAX_QUEUE_LENGTH = 600;
const DEFAULT_FLUSH_INTERVAL_MS = 10_000;
/** Folga do `flushIfDue`: o GPS também chega a cada ~10 s, e um atraso de milissegundos faria pular uma rodada inteira. */
const DUE_TOLERANCE = 0.9;

function isGeoPoint(value: unknown): value is { readonly latitude: number; readonly longitude: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)['latitude'] === 'number' &&
    typeof (value as Record<string, unknown>)['longitude'] === 'number'
  );
}

/** Nunca confia no disco sem checar a forma — um cofre corrompido não pode virar um fix inválido mandado ao servidor. */
function isValidFix(value: unknown): value is LocationFix {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (!isGeoPoint(v['point']) || typeof v['at'] !== 'string' || typeof v['mocked'] !== 'boolean') return false;
  if (v['heading'] !== undefined && typeof v['heading'] !== 'number') return false;
  if (v['speedMps'] !== undefined && typeof v['speedMps'] !== 'number') return false;
  if (v['accuracyM'] !== undefined && typeof v['accuracyM'] !== 'number') return false;
  return true;
}

/** Erro que vale repetir depois — o lote continua na fila. O resto (sessão morta, corpo recusado) descarta. */
function isRetryableSendFailure(result: Extract<Result<void>, { readonly ok: false }>): boolean {
  const kind = result.error.kind;
  return kind === 'network' || kind === 'unavailable' || kind === 'rate_limited' || kind === 'unknown';
}

export function createLocationSender(options: LocationSenderOptions): LocationSender {
  const key = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const maxBatchSize = options.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE;
  const maxQueueLength = options.maxQueueLength ?? DEFAULT_MAX_QUEUE_LENGTH;
  const flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;

  let queue: LocationFix[] = [];
  let writeChain: Promise<void> = Promise.resolve();
  let loadPromise: Promise<void> | null = null;
  let flushPromise: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const now = options.now ?? Date.now;
  let lastFlushAtMs = Number.NEGATIVE_INFINITY;
  /** Muda a cada `clear()`: um envio em voo de antes não pode mexer na fila de depois. */
  let generation = 0;

  function persist(): Promise<void> {
    const snapshot = JSON.stringify(queue);
    const next = writeChain.then(() => options.storage.setItem(key, snapshot)).catch((error) => options.onFlushError?.(error));
    writeChain = next;
    return next;
  }

  /** Carrega o que sobrou de uma execução anterior e PREPÕE ao que já foi enfileirado nesta, nunca sobrescreve. */
  function load(): Promise<void> {
    loadPromise ??= (async () => {
      let persisted: LocationFix[] = [];
      try {
        const raw = await options.storage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) persisted = parsed.filter(isValidFix);
        }
      } catch (error) {
        options.onFlushError?.(error);
      }
      queue = [...persisted, ...queue];
      if (queue.length > maxQueueLength) {
        const dropped = queue.length - maxQueueLength;
        queue = queue.slice(-maxQueueLength);
        options.onDropped?.(dropped, 'queue_full');
      }
    })();
    return loadPromise;
  }

  function enqueue(fix: LocationFix): void {
    queue.push(fix);
    if (queue.length > maxQueueLength) {
      const dropped = queue.length - maxQueueLength;
      queue = queue.slice(-maxQueueLength);
      options.onDropped?.(dropped, 'queue_full');
    }
    void load(); // garante que o que foi persistido antes do boot entra na fila (uma vez só, idempotente)
    void persist();
  }

  async function flushOnce(): Promise<void> {
    await load();
    const started = generation;
    while (queue.length > 0) {
      const batch = queue.slice(0, maxBatchSize);
      let result: Result<void>;
      try {
        result = await options.send(batch);
      } catch (error) {
        options.onFlushError?.(error);
        return; // falha de transporte inesperada: tenta de novo no próximo flush, sem consumir a fila
      }
      if (started !== generation) return;
      if (result.ok) {
        queue = queue.slice(batch.length);
        await persist();
        continue; // pode haver mais lotes represados — manda o próximo já
      }
      if (isRetryableSendFailure(result)) return; // fica para o próximo flush, sem perder nada
      // Definitivo: este lote nunca vai passar (sessão morta, corpo recusado) — descarta e segue.
      queue = queue.slice(batch.length);
      options.onDropped?.(batch.length, 'rejected');
      await persist();
    }
  }

  function flushNow(): Promise<void> {
    if (queue.length > 0) lastFlushAtMs = now();
    flushPromise ??= flushOnce().finally(() => {
      flushPromise = null;
    });
    return flushPromise;
  }

  return {
    enqueue,
    flushNow,
    flushIfDue: () => (now() - lastFlushAtMs >= flushIntervalMs * DUE_TOLERANCE ? flushNow() : (flushPromise ?? Promise.resolve())),
    start() {
      if (timer) return;
      timer = setInterval(() => void flushNow(), flushIntervalMs);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    async clear() {
      if (timer) clearInterval(timer);
      timer = null;
      generation += 1;
      queue = [];
      await load(); // leitura do disco ainda em curso traria a fila antiga de volta depois do apagar
      queue = [];
      await persist();
    },
    queueLength: () => queue.length,
  };
}
