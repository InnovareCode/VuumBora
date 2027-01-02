/**
 * Conferência de uma cópia (docs/contrato-admin-backup.md §Cópia): abre, lista as tabelas. NUNCA
 * toca em banco nenhum — `pg_restore --list` só lê o arquivo do dump.
 */
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { readTarFromNodeStream } from './tar.js';
import { createDecryptStream, BackupCryptoError } from './backup-crypto.js';
import { listDumpContents } from './pg-dump.js';
import { countTablesWithData, truncateErrorDetail } from './policy.js';

export class VerifyJobError extends Error {
  constructor(
    message: string,
    readonly code: 'file_corrupt' | 'key_mismatch' | 'documents_failed',
  ) {
    super(message);
    this.name = 'VerifyJobError';
  }
}

export type VerifyResult = { tablesCount: number; documentsCount: number; manifest: Record<string, unknown> | null };

/** `vbkPath` já precisa estar no disco (baixado do Drive pelo chamador). Usa `workDir` como scratch e limpa tudo ao final. */
export async function verifyBackupPackage(vbkPath: string, backupKey: Buffer, workDir: string): Promise<VerifyResult> {
  await fs.mkdir(workDir, { recursive: true });
  const tarPath = path.join(workDir, 'conferencia.tar');
  try {
    await pipeline(createReadStream(vbkPath), createDecryptStream(backupKey), createWriteStream(tarPath, { mode: 0o600 }));
  } catch (error) {
    if (error instanceof BackupCryptoError && error.code === 'WRONG_KEY') {
      throw new VerifyJobError('A chave de backup atual não abre esta cópia.', 'key_mismatch');
    }
    throw new VerifyJobError(`A cópia não abriu: ${truncateErrorDetail((error as Error).message)}`, 'file_corrupt');
  }

  let manifest: Record<string, unknown> | null = null;
  let documentsCount = 0;
  let dumpExtracted = false;
  const dumpFile = path.join(workDir, 'banco.dump');
  try {
    for await (const entry of readTarFromNodeStream(createReadStream(tarPath))) {
      if (entry.type === 'directory') continue;
      if (entry.name === 'manifesto.json') {
        const chunks: Buffer[] = [];
        for await (const c of entry.body()) chunks.push(c);
        try {
          manifest = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        } catch {
          manifest = null;
        }
      } else if (entry.name === 'banco.dump') {
        await pipeline(entry.body(), createWriteStream(dumpFile, { mode: 0o600 }));
        dumpExtracted = true;
      } else if (entry.name.startsWith('documentos/')) {
        documentsCount += 1;
        for await (const _chunk of entry.body()) {
          /* descarta o conteúdo: só a conferência do banco importa aqui */
        }
      } else {
        for await (const _chunk of entry.body()) {
          /* chaves.json e afins: não fazem parte da conferência */
        }
      }
    }
  } catch (error) {
    throw new VerifyJobError(`Não deu para ler o pacote desta cópia: ${truncateErrorDetail((error as Error).message)}`, 'file_corrupt');
  }

  if (!dumpExtracted) throw new VerifyJobError('Esta cópia não tem "banco.dump" dentro do pacote.', 'file_corrupt');

  let tablesCount: number;
  try {
    const listing = await listDumpContents(dumpFile);
    tablesCount = countTablesWithData(listing);
  } catch (error) {
    throw new VerifyJobError(`O dump desta cópia não passou em "pg_restore --list": ${truncateErrorDetail((error as Error).message)}`, 'file_corrupt');
  } finally {
    await fs.rm(dumpFile, { force: true });
    await fs.rm(tarPath, { force: true });
  }

  return { tablesCount, documentsCount, manifest };
}
