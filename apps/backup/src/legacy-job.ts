/**
 * Roda a rotina antiga (`scripts/backup/backup-postgres.sh`) com as mesmas variáveis de sempre
 * (docs/backup-e-restauracao.md) mais a conexão em `PG*`, para a senha não ir em argumento. Só troca QUEM decide a hora
 * de rodar (o `crond` de antes vira este agendador) e registra o resultado em `backup_runs`
 * (`trigger='legacy'`), para a tela do painel enxergar a rotina antiga também.
 */
import { spawn } from 'node:child_process';
import { pgEnvFromUrl, truncateErrorDetail } from './policy.js';

export class LegacyJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LegacyJobError';
  }
}

const MAX_OUTPUT_CHARS = 4000;

export type LegacyEnv = {
  DATABASE_URL: string;
  BACKUP_PASSPHRASE?: string;
  BACKUP_DIR?: string;
  RCLONE_REMOTE?: string;
  RETENTION_DAYS?: string;
  HEALTHCHECK_URL?: string;
};

/** Roda o script e devolve a última linha de saída (ex.: `[backup] ok: vuumbora-....dump.enc ...`) para `backup_runs.file_name`/tamanho, quando der para extrair. */
export async function runLegacyBackup(scriptPath: string, env: LegacyEnv): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('sh', [scriptPath], { env: { ...process.env, ...env, ...pgEnvFromUrl(env.DATABASE_URL), BACKUP_USE_PGENV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS) stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS) stderr += d.toString('utf8');
    });
    child.on('error', (err) => reject(new LegacyJobError(`Não foi possível iniciar a rotina antiga: ${err.message}.`)));
    child.on('close', (code) => {
      if (code === 0) return resolve({ stdout });
      // A saída do script (stdout/stderr) nunca inclui BACKUP_PASSPHRASE nem a senha do banco (vão
      // por env, não aparecem em log do próprio script — ver backup-postgres.sh). Ainda assim
      // recorta, por segurança extra (error_detail tem limite de 300 caracteres de qualquer jeito).
      reject(new LegacyJobError(truncateErrorDetail(`A rotina antiga terminou com código ${code}: ${(stderr || stdout).trim() || '(sem saída)'}`, 1000)));
    });
  });
}

/** Extrai `vuumbora-<stamp>.dump.enc` e o tamanho em bytes da última linha `[backup] ok: ...` do script, se houver. */
export function parseLegacySuccessLine(stdout: string): { fileName: string | null; sizeBytes: number | null } {
  const match = stdout.match(/\[backup\] ok: (\S+) (\d+) bytes/);
  if (!match) return { fileName: null, sizeBytes: null };
  return { fileName: match[1]!, sizeBytes: Number(match[2]) };
}
