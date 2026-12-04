/**
 * Armazenamento de documentos VIVO (F3, 03/12/2026 — mesma pendência do `geo-runtime.ts`, ver o cabeçalho
 * dele para o raciocínio completo de cache-aside/TTL/replica-safety/limitação declarada sem NOTIFY).
 *
 * Só entra em jogo quando a linha de `document_storage_settings` (migração 0043) tem credencial COMPLETA —
 * `local` (desenvolvimento) nunca é escrito nesta tabela (§2.4 do documento), então o driver local do
 * ambiente nunca é substituído por este módulo; ele é o próprio `fallback`.
 */
import type { Pool } from 'pg';
import { createS3DocumentStorage } from './document-storage-s3.js';
import type { DocumentStorageSetup } from './document-storage-config.js';
import { decryptSecret } from './secret-box.js';
import { STORAGE_SECRET_AAD } from './operations-settings-seed.js';
import { findDocumentStorageSettings, type DocumentStorageSettingsRow } from '../repositories/operations-settings-repository.js';

export interface DocumentStorageRuntime {
  current(): Promise<DocumentStorageSetup | null>;
}

export interface DocumentStorageRuntimeLog {
  warn(obj: Record<string, unknown>): void;
}

export interface CreateDocumentStorageRuntimeOptions {
  readonly pool: Pool;
  readonly encryptionKey: Buffer | null;
  /** O que o ambiente deu no boot (`lib/document-storage-config.ts`) — usado quando o banco falha, quando a
   * credencial salva está incompleta/ilegível, e como fonte do `urlTtlSeconds` (a tabela do painel não guarda TTL). */
  readonly fallback: DocumentStorageSetup | null;
  readonly log: DocumentStorageRuntimeLog;
  readonly pollMs?: number;
  readonly now?: () => number;
}

export function createDocumentStorageRuntime(options: CreateDocumentStorageRuntimeOptions): DocumentStorageRuntime {
  const pollMs = options.pollMs ?? 15_000;
  const now = options.now ?? Date.now;

  let active: DocumentStorageSetup | null = options.fallback;
  let configVersion: string | null = null;
  let checkedAt = -Infinity;
  let inFlight: Promise<void> | null = null;
  // Só o cliente S3 CRIADO AQUI (nunca o `fallback.storage` original, cujo ciclo de vida é do chamador — app.ts).
  let ownedStorage: DocumentStorageSetup['storage'] | null = null;

  async function refresh(): Promise<void> {
    let row: DocumentStorageSettingsRow;
    try {
      row = await findDocumentStorageSettings(options.pool);
    } catch (err) {
      options.log.warn({ event: 'document_storage_runtime_refresh_failed', message: err instanceof Error ? err.message : String(err) });
      return;
    }
    if (row.configVersion === configVersion) return;
    configVersion = row.configVersion;

    if (!row.bucket || !row.region || !row.accessKeyId || !row.secretAccessKeyEnc) {
      active = options.fallback; // sem credencial completa no painel: volta ao que o ambiente deu no boot (pode ser null)
      return;
    }
    if (!options.encryptionKey) {
      options.log.warn({ event: 'document_storage_runtime_secret_unreadable', reason: 'encryption_key_missing' });
      active = options.fallback;
      return;
    }

    let secretAccessKey: string;
    try {
      secretAccessKey = decryptSecret(row.secretAccessKeyEnc, options.encryptionKey, STORAGE_SECRET_AAD);
    } catch {
      options.log.warn({ event: 'document_storage_runtime_secret_unreadable', reason: 'decrypt_failed' });
      active = options.fallback;
      return;
    }

    const urlTtlSeconds = options.fallback?.urlTtlSeconds ?? 300;
    const storage = createS3DocumentStorage({
      ...(row.endpoint ? { endpoint: row.endpoint } : {}),
      region: row.region,
      bucket: row.bucket,
      accessKeyId: row.accessKeyId,
      secretAccessKey,
      forcePathStyle: row.forcePathStyle,
    });
    if (ownedStorage) ownedStorage.close().catch(() => undefined); // fecha o cliente anterior CRIADO AQUI, em segundo plano
    ownedStorage = storage;
    active = { storage, urlTtlSeconds };
  }

  return {
    async current() {
      if (now() - checkedAt >= pollMs) {
        checkedAt = now();
        if (!inFlight) inFlight = refresh().finally(() => { inFlight = null; });
        await inFlight;
      }
      return active;
    },
  };
}
