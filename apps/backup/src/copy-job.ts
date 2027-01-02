/**
 * Monta o pacote `.vbk` (docs/contrato-admin-backup.md §Cópia): dump do banco, confere que lê de
 * volta (`pg_restore --list`), empacota com os documentos e `chaves.json`, cifra em fluxo. Não fala
 * com o Drive — isso é do chamador (requests.ts/scheduler.ts), para esta parte ficar testável só
 * com Postgres local, sem rede nenhuma.
 */
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { dumpDatabase, listDumpContents } from './pg-dump.js';
import { countTablesWithData, backupFileName, truncateErrorDetail } from './policy.js';
import { createTarReadable, type TarEntryInput } from './tar.js';
import { createEncryptStream, keyFingerprint } from './backup-crypto.js';
import { documentEntries, documentsAvailable, countDocuments } from './documents.js';
import { logger } from './logger.js';

export class CopyJobError extends Error {
  constructor(
    message: string,
    readonly code: 'dump_failed' | 'documents_failed' | 'key_missing',
  ) {
    super(message);
    this.name = 'CopyJobError';
  }
}

export type BuildPackageOptions = {
  databaseUrl: string;
  backupKey: Buffer;
  documentsDir: string | null;
  includeDocuments: boolean;
  /** `ADMIN_TOTP_ENCRYPTION_KEY` já aberta (texto puro) — `null` se a API ainda não lacrou nada. */
  serverMasterKey: string | null;
  /** Pasta de trabalho (apagada pelo chamador); aqui só o dump intermediário, em texto puro, fica de passagem. */
  workDir: string;
  now?: Date;
};

export type BuildPackageResult = {
  vbkPath: string;
  fileName: string;
  sizeBytes: number;
  tablesCount: number;
  documentsCount: number;
  keyFingerprint: string;
};

const MIN_DUMP_BYTES = 1024;

async function* tarEntries(opts: {
  manifest: Record<string, unknown>;
  dumpFile: string;
  dumpSize: number;
  documentsDir: string | null;
  includeDocs: boolean;
  chaves: Record<string, unknown>;
}): AsyncGenerator<TarEntryInput> {
  const manifestBuf = Buffer.from(JSON.stringify(opts.manifest, null, 2));
  yield { type: 'file', name: 'manifesto.json', size: manifestBuf.length, body: (async function* () { yield manifestBuf; })() };
  yield { type: 'file', name: 'banco.dump', size: opts.dumpSize, body: createReadStream(opts.dumpFile) };
  if (opts.includeDocs && opts.documentsDir) {
    yield { type: 'directory', name: 'documentos' };
    yield* documentEntries(opts.documentsDir);
  }
  const chavesBuf = Buffer.from(JSON.stringify(opts.chaves, null, 2));
  yield { type: 'file', name: 'chaves.json', size: chavesBuf.length, body: (async function* () { yield chavesBuf; })() };
}

export async function buildBackupPackage(opts: BuildPackageOptions): Promise<BuildPackageResult> {
  const now = opts.now ?? new Date();
  await fs.mkdir(opts.workDir, { recursive: true });
  const dumpFile = path.join(opts.workDir, 'banco.dump');
  const vbkPath = path.join(opts.workDir, 'saida.vbk');

  try {
    await dumpDatabase(opts.databaseUrl, dumpFile);
  } catch (error) {
    throw new CopyJobError(`O dump do banco falhou: ${truncateErrorDetail((error as Error).message)}`, 'dump_failed');
  }

  const dumpStat = await fs.stat(dumpFile);
  if (dumpStat.size < MIN_DUMP_BYTES) {
    await fs.rm(dumpFile, { force: true });
    throw new CopyJobError(`O dump saiu suspeito de pequeno (${dumpStat.size} bytes).`, 'dump_failed');
  }

  let tablesCount: number;
  try {
    const listing = await listDumpContents(dumpFile);
    tablesCount = countTablesWithData(listing);
  } catch (error) {
    await fs.rm(dumpFile, { force: true });
    throw new CopyJobError(`O dump não passou em "pg_restore --list": ${truncateErrorDetail((error as Error).message)}`, 'dump_failed');
  }

  const includeDocs = opts.includeDocuments && (await documentsAvailable(opts.documentsDir));
  let documentsCount = 0;
  if (opts.includeDocuments && opts.documentsDir) {
    try {
      documentsCount = includeDocs ? await countDocuments(opts.documentsDir) : 0;
    } catch (error) {
      await fs.rm(dumpFile, { force: true });
      throw new CopyJobError(`Falha ao ler os documentos: ${truncateErrorDetail((error as Error).message)}`, 'documents_failed');
    }
  }

  const manifest = {
    version: 1,
    createdAt: now.toISOString(),
    tablesCount,
    documentsIncluded: includeDocs,
    documentsCount,
    serverMasterKeyIncluded: Boolean(opts.serverMasterKey),
  };
  const chaves = opts.serverMasterKey ? { serverMasterKey: opts.serverMasterKey } : {};

  try {
    const entries = tarEntries({ manifest, dumpFile, dumpSize: dumpStat.size, documentsDir: opts.documentsDir, includeDocs, chaves });
    await pipeline(createTarReadable(entries), createEncryptStream(opts.backupKey), createWriteStream(vbkPath, { mode: 0o600 }));
  } finally {
    await fs.rm(dumpFile, { force: true }); // nunca deixa o dump em texto puro no disco além do necessário
  }

  const vbkStat = await fs.stat(vbkPath);
  const fileName = backupFileName(now);
  logger.info('copy_job.package_built', { fileName, sizeBytes: vbkStat.size, tablesCount, documentsCount });
  return { vbkPath, fileName, sizeBytes: vbkStat.size, tablesCount, documentsCount, keyFingerprint: keyFingerprint(opts.backupKey) };
}
