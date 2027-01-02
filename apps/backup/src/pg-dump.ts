/**
 * `pg_dump`/`pg_restore` como processo filho. A senha do banco vai por variável de ambiente
 * (`pgEnvFromUrl`), nunca em argumento de linha de comando (legível por qualquer `ps`).
 */
import { spawn } from 'node:child_process';
import { chmod } from 'node:fs/promises';
import { pgEnvFromUrl } from './policy.js';

export class PgToolError extends Error {
  constructor(
    message: string,
    readonly tool: 'pg_dump' | 'pg_restore',
  ) {
    super(message);
    this.name = 'PgToolError';
  }
}

const MAX_STDERR_CHARS = 4000;

function run(tool: 'pg_dump' | 'pg_restore', args: string[], env: Record<string, string>): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      if (stdout.length < 200_000) stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < MAX_STDERR_CHARS) stderr += d.toString('utf8');
    });
    child.on('error', (err) => reject(new PgToolError(`Não foi possível iniciar "${tool}": ${err.message}.`, tool)));
    child.on('close', (code) => {
      if (code === 0) return resolve({ stdout });
      // stderr do pg_dump/pg_restore nunca carrega a senha (ela vem por env, não aparece na
      // mensagem de erro do cliente), só host/porta/banco/motivo — seguro para error_detail.
      reject(new PgToolError(`"${tool}" terminou com código ${code}: ${stderr.trim().slice(0, MAX_STDERR_CHARS) || '(sem saída de erro)'}`, tool));
    });
  });
}

/** `pg_dump --format=custom --no-owner` para `destFile`. Sem dono: a restauração não depende de o usuário existir no destino. COM privilégios: sem eles o banco restaurado derruba o acesso do papel restrito da API. */
export async function dumpDatabase(databaseUrl: string, destFile: string): Promise<void> {
  const env = pgEnvFromUrl(databaseUrl);
  await run('pg_dump', ['--format=custom', '--no-owner', `--file=${destFile}`], env);
  // `pg_dump` cria o arquivo com o umask do processo (tipicamente 0644) — o dump é o banco inteiro em
  // texto aberto até ser cifrado pelo chamador; 0600 na hora, não "depois que alguém lembrar".
  await chmod(destFile, 0o600);
}

/** `pg_restore --list`: confirma que o dump lê de volta, sem tocar em banco nenhum. Devolve o índice (para `countTablesWithData`). */
export async function listDumpContents(dumpFile: string): Promise<string> {
  const { stdout } = await run('pg_restore', ['--list', dumpFile], {});
  return stdout;
}

/** Restaura `dumpFile` em `targetDatabaseUrl` (tem de estar vazio — usado só pelo drill de teste/restauração manual, nunca pelo serviço em produção). */
export async function restoreDatabase(targetDatabaseUrl: string, dumpFile: string): Promise<void> {
  const env = pgEnvFromUrl(targetDatabaseUrl);
  await run('pg_restore', ['--no-owner', `--dbname=${env['PGDATABASE']}`, dumpFile], env);
}

/** `pg_dump --version`: major do cliente instalado na imagem, para comparar com o do servidor. */
export async function pgDumpClientMajor(): Promise<number | null> {
  const { stdout } = await run('pg_dump', ['--version'], {});
  const m = stdout.match(/(\d+)(?:\.\d+)?/);
  return m ? Number(m[1]) : null;
}
