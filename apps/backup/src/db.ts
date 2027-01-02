/** Conexão com o Postgres. Conta DONA do banco (não o papel restrito vuumbora_api). */
import { Pool, type PoolClient } from 'pg';
import { env } from './env.js';
import { logger } from './logger.js';

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

// Nunca logar `err` inteiro: pode ecoar a connection string (usuário/senha do banco).
pool.on('error', (err) => {
  logger.error('db.pool_idle_error', { message: err.message });
});

export async function checkDatabaseConnection(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}

/** Roda `fn` dentro de uma transação (BEGIN/COMMIT, ROLLBACK em erro). */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
