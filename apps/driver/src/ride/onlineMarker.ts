/**
 * "Eu estava online há pouco": marca no aparelho, renovada enquanto a captura roda e apagada quando o motorista (ou o
 * servidor) desliga. Serve para UMA pergunta: o app abriu do zero porque o Android o encerrou com o motorista no ar?
 * Sem ela, quem tocava no aviso de corrida num celular lento caía para offline sem ter pedido. Só guarda um horário.
 */
import type { SessionStoragePort } from '@vuumbora/api-client/identity';

const KEY = 'vuumbora-driver-online-at';
/** Não grava a cada leitura do GPS. */
export const ONLINE_MARK_INTERVAL_MS = 30_000;
/** Mais velha que isto, reabrir o app não religa nada: o motorista decide. */
export const ONLINE_MARK_MAX_AGE_MS = 5 * 60_000;

export interface OnlineMarker {
  touch(nowMs: number): void;
  clear(): void;
  wasRecentlyOnline(nowMs: number): Promise<boolean>;
}

export function createOnlineMarker(storage: SessionStoragePort): OnlineMarker {
  let writtenAtMs = 0;
  // Uma gravação por vez, na ordem: apagar nunca é desfeito por um "ainda online" que estava no meio do caminho.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = (write: () => Promise<void>) => void (queue = queue.then(write).catch(() => undefined));
  return {
    touch(nowMs) {
      if (nowMs - writtenAtMs < ONLINE_MARK_INTERVAL_MS) return;
      writtenAtMs = nowMs;
      enqueue(() => storage.setItem(KEY, String(nowMs)));
    },
    clear() {
      writtenAtMs = 0;
      enqueue(() => storage.removeItem(KEY));
    },
    async wasRecentlyOnline(nowMs) {
      await queue;
      const saved = Number(await storage.getItem(KEY).catch(() => null));
      const age = nowMs - saved;
      return saved > 0 && age >= 0 && age <= ONLINE_MARK_MAX_AGE_MS;
    },
  };
}
