/**
 * Prova de ponta a ponta com Postgres real (docs/contrato-admin-backup.md §Cópia, critério de
 * aceite): copia -> cifra -> abre -> restaura em banco vazio -> compara contagem de linhas por
 * tabela. Documentos idênticos byte a byte. Precisa de duas variáveis de ambiente (cluster
 * descartável, nunca o banco de produção):
 *
 *   BACKUP_TEST_SOURCE_URL    banco de ORIGEM (o que seria o "vuumbora" de produção)
 *   BACKUP_TEST_TARGET_URL    banco de DESTINO da restauração — tem de já existir e estar VAZIO
 *
 * Os dois nomes precisam terminar em "_test"/"_target" (não em "vuumbora" nem "producao"), mesma
 * cautela do `apps/api/test/helpers/setup.ts`: teste não pode arriscar encostar em banco real.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import os from 'node:os';
import { Client } from 'pg';
import { buildBackupPackage } from '../src/copy-job.js';
import { decryptFile, generateBackupKey } from '../src/backup-crypto.js';
import { readTarFromNodeStream } from '../src/tar.js';
import { restoreDatabase } from '../src/pg-dump.js';
import { verifyBackupPackage } from '../src/verify-job.js';

const SOURCE_URL = process.env['BACKUP_TEST_SOURCE_URL'];
const TARGET_URL = process.env['BACKUP_TEST_TARGET_URL'];
const DOCS_FIXTURE = process.env['BACKUP_TEST_DOCS_DIR'];

function assertTestDatabase(url: string, label: string): void {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!/_test|_target/.test(name)) throw new Error(`${label}: banco "${name}" não parece descartável (esperado nome com "_test"/"_target").`);
}

async function tableCounts(url: string): Promise<Record<string, number>> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public' order by tablename");
    const counts: Record<string, number> = {};
    for (const { tablename } of rows) {
      const r = await client.query(`select count(*)::int as c from "${tablename}"`);
      counts[tablename] = r.rows[0].c;
    }
    return counts;
  } finally {
    await client.end();
  }
}

async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function walkFiles(dir: string, base = ''): Promise<string[]> {
  const out: string[] = [];
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    const rel = path.posix.join(base, item.name);
    if (item.isDirectory()) out.push(...(await walkFiles(path.join(dir, item.name), rel)));
    else out.push(rel);
  }
  return out.sort();
}

test(
  'copy+restore: cópia real do Postgres abre, restaura em banco vazio e bate contagem de linhas por tabela; documentos idênticos',
  { skip: !SOURCE_URL || !TARGET_URL ? 'defina BACKUP_TEST_SOURCE_URL e BACKUP_TEST_TARGET_URL (cluster descartável) para rodar esta prova' : false },
  async () => {
    assertTestDatabase(SOURCE_URL!, 'BACKUP_TEST_SOURCE_URL');
    assertTestDatabase(TARGET_URL!, 'BACKUP_TEST_TARGET_URL');

    const before = await tableCounts(SOURCE_URL!);
    assert.ok(Object.keys(before).length > 0, 'o banco de origem precisa ter ao menos uma tabela para a prova valer algo');

    const key = generateBackupKey();
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vbk-copy-'));
    const result = await buildBackupPackage({
      databaseUrl: SOURCE_URL!,
      backupKey: key,
      documentsDir: DOCS_FIXTURE ?? null,
      includeDocuments: Boolean(DOCS_FIXTURE),
      serverMasterKey: 'chave-fake-do-admin-totp-para-o-teste',
      workDir,
    });
    assert.ok(result.sizeBytes > 0);
    assert.ok(result.tablesCount >= Object.keys(before).length - 1); // tolera tabela(s) realmente vazias sem "TABLE DATA" no índice
    // O pacote intermediário (banco inteiro, só cifrado na saída) nasce 0600 — nunca legível por outro usuário do
    // SO. NTFS (Windows) não tem bits de permissão Unix de verdade — o próprio Node reporta 0666 ali mesmo
    // passando `mode: 0o600` pro createWriteStream; só em produção (contêiner Linux) o modo importa de fato.
    if (process.platform !== 'win32') {
      assert.equal((await fs.stat(result.vbkPath)).mode & 0o777, 0o600);
    }

    // Abre o .vbk (fora do fluxo de verify-job) para extrair banco.dump e os documentos, e restaurar de verdade.
    const openedTar = path.join(workDir, 'aberto.tar');
    await decryptFile(result.vbkPath, openedTar, key);

    const restoredDocsDir = path.join(workDir, 'documentos-restaurados');
    await fs.mkdir(restoredDocsDir, { recursive: true });
    let dumpPath = '';
    let chaves: Record<string, unknown> | null = null;
    for await (const entry of readTarFromNodeStream(createReadStream(openedTar))) {
      if (entry.type === 'directory') continue;
      if (entry.name === 'banco.dump') {
        dumpPath = path.join(workDir, 'banco.dump');
        await pipeline(entry.body(), createWriteStream(dumpPath));
      } else if (entry.name.startsWith('documentos/')) {
        const rel = entry.name.slice('documentos/'.length);
        const dest = path.join(restoredDocsDir, rel);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await pipeline(entry.body(), createWriteStream(dest));
      } else if (entry.name === 'chaves.json') {
        const chunks: Buffer[] = [];
        for await (const c of entry.body()) chunks.push(c);
        chaves = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } else {
        for await (const _c of entry.body()) {
          /* manifesto.json já é coberto pelo verify-job abaixo */
        }
      }
    }
    assert.ok(dumpPath, 'o pacote precisa ter banco.dump');
    assert.deepEqual(chaves, { serverMasterKey: 'chave-fake-do-admin-totp-para-o-teste' });

    await restoreDatabase(TARGET_URL!, dumpPath);
    const after = await tableCounts(TARGET_URL!);
    assert.deepEqual(after, before, 'a contagem de linhas por tabela tem de ser IDÊNTICA entre origem e restaurado');

    if (DOCS_FIXTURE) {
      const originalFiles = await walkFiles(DOCS_FIXTURE);
      const restoredFiles = await walkFiles(restoredDocsDir);
      assert.deepEqual(restoredFiles, originalFiles, 'os mesmos arquivos (mesmos nomes) têm de vir de volta');
      for (const rel of originalFiles) {
        const a = await sha256OfFile(path.join(DOCS_FIXTURE, rel));
        const b = await sha256OfFile(path.join(restoredDocsDir, rel));
        assert.equal(b, a, `documento "${rel}" não veio byte a byte idêntico`);
      }
    }

    // A conferência (verify-job), que NUNCA toca em banco, também tem de bater com o manifesto real.
    const verify = await verifyBackupPackage(result.vbkPath, key, path.join(workDir, 'verify'));
    assert.equal(verify.tablesCount, result.tablesCount);
    assert.equal(verify.documentsCount, result.documentsCount);

    await fs.rm(workDir, { recursive: true, force: true });
  },
);
