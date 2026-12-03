/**
 * Armazenamento da FILA PERSISTENTE de posição do motorista (M5, fatia C10 — `createLocationSender`
 * em `@vuumbora/api-client/driver`, §5/N13 do `docs/plano-m5.md`).
 *
 * **Não é o cofre de sessão** (`createDeviceSessionStorage`, `@vuumbora/ui`): aquele usa
 * `expo-secure-store` (Keychain/Keystore), que no Android tem um teto de poucos KB por chave — a
 * fila (até `maxQueueLength` fixos, serializada em JSON) passa isso fácil (600 fixes × ~100 bytes
 * ≈ 60 KB). Por isso um arquivo comum (`expo-file-system`, já dependência deste app): a posição não
 * é segredo de autenticação, não precisa do cofre, precisa de espaço.
 *
 * **Web: só memória.** `expo-file-system` não tem suporte no web (a própria lib avisa e não faz
 * nada de verdade) — mesma regra já usada para a sessão no web (`deviceSessionStorage.ts`, `@vuumbora/ui`):
 * prévia de desenvolvimento, nunca a entrega; a fila some ao recarregar a página.
 */
import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import type { SessionStoragePort } from '@vuumbora/api-client/identity';

function createMemoryLocationQueueStorage(): SessionStoragePort {
  const items = new Map<string, string>();
  return {
    getItem: async (key) => items.get(key) ?? null,
    async setItem(key, value) {
      items.set(key, value);
    },
    async removeItem(key) {
      items.delete(key);
    },
  };
}

/** Nomes de chave controlados por nós (`DEFAULT_STORAGE_KEY` do pacote) — nunca vêm de fora. */
function fileFor(key: string): File {
  return new File(Paths.document, `${key}.json`);
}

function createFileLocationQueueStorage(): SessionStoragePort {
  return {
    async getItem(key) {
      const file = fileFor(key);
      if (!file.exists) return null;
      return await file.text();
    },
    async setItem(key, value) {
      const file = fileFor(key);
      if (!file.exists) file.create({ intermediates: true, overwrite: true });
      await file.write(value);
    },
    async removeItem(key) {
      const file = fileFor(key);
      if (file.exists) file.delete();
    },
  };
}

export function createLocationQueueStorage(): SessionStoragePort {
  // `expo-file-system` (API nova, `File`/`Paths`) não existe de verdade no web — ver JSDoc acima.
  return Platform.OS === 'web' ? createMemoryLocationQueueStorage() : createFileLocationQueueStorage();
}
