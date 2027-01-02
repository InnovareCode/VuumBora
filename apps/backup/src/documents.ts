/**
 * Documentos dos motoristas (pasta montada só leitura, `DOCUMENTS_DIR`) para dentro do `.vbk`, sob
 * `documentos/`. Ausente = `documentsAvailable=false`: a cópia segue só com o banco, sem erro.
 */
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import type { TarEntryInput } from './tar.js';

export async function documentsAvailable(documentsDir: string | null): Promise<boolean> {
  if (!documentsDir) return false;
  try {
    const stat = await fs.stat(documentsDir);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

async function* walk(dir: string, base: string): AsyncGenerator<{ absPath: string; relPath: string; size: number; mtime: Date }> {
  const items = await fs.readdir(dir, { withFileTypes: true });
  for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, item.name);
    const rel = path.posix.join(base, item.name);
    if (item.isDirectory()) {
      yield* walk(abs, rel);
    } else if (item.isFile()) {
      const stat = await fs.stat(abs);
      yield { absPath: abs, relPath: rel, size: stat.size, mtime: stat.mtime };
    }
    // symlinks e outros tipos especiais: ignorados de propósito (documentos são sempre arquivos comuns).
  }
}

/** Gera as entradas do tar para `documentos/<relativo>`, em ordem estável (nome). Não lê tudo de uma vez: cada arquivo é seu próprio stream. */
export async function* documentEntries(documentsDir: string): AsyncGenerator<TarEntryInput> {
  for await (const file of walk(documentsDir, 'documentos')) {
    yield { type: 'file', name: file.relPath, size: file.size, mtime: file.mtime, body: createReadStream(file.absPath) };
  }
}

/** Quantos arquivos há (para `backup_runs.documents_count`). Percorre a árvore de novo — pastas de documentos não são grandes o bastante para isso pesar. */
export async function countDocuments(documentsDir: string): Promise<number> {
  let count = 0;
  for await (const _file of walk(documentsDir, 'documentos')) count++;
  return count;
}
