/**
 * Conexões do arnês C8 (`docs/plano-m5.md` §11/§12). Dois pools:
 *   - `owner`: credencial DONA — migra o banco e grava fixtures que a API não tem permissão de escrever
 *     (mesmo padrão de `apps/api/test/helpers/*`).
 *   - `api`:   papel de runtime `vuumbora_api` (SET ROLE), o MESMO papel com que a API roda em produção —
 *     é esta conexão que passa para as funções de serviço reais (`requestTrip`, `acceptOffer`, ...).
 *
 * **Recusa rodar fora de banco de teste**: o nome do banco tem de terminar em `_test` (mesma regra de
 * `apps/api/test/helpers/setup.ts`) — nunca aponte isto para homologação nem produção. Variável:
 * `CARGA_M5_DATABASE_URL` (ou `DATABASE_URL`, se a primeira não existir).
 */
import pg from 'pg';

function databaseNameOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  } catch {
    return '';
  }
}

function assertTestDatabase(url: string): void {
  const name = databaseNameOf(url);
  if (!name.endsWith('_test')) {
    throw new Error(
      `carga-m5: recusado. O banco tem de terminar em "_test" (encontrado: "${name || '(vazio)'}"). ` +
        `Defina CARGA_M5_DATABASE_URL ou DATABASE_URL apontando para um Postgres de teste local — nunca homologação/produção.`,
    );
  }
}

export const OWNER_DATABASE_URL = process.env['CARGA_M5_DATABASE_URL'] ?? process.env['DATABASE_URL'] ?? '';
assertTestDatabase(OWNER_DATABASE_URL);

const roleUrl = new URL(OWNER_DATABASE_URL);
roleUrl.searchParams.set('options', '-c role=vuumbora_api');
export const API_ROLE_DATABASE_URL = roleUrl.toString();

/** Pool do DONO: migração e fixtures que a API não escreve. */
export const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 10 });
/** Pool do PAPEL DE RUNTIME: o mesmo que as funções de serviço reais usam em produção. `max` alto de propósito —
 * é o arnês de CARGA; a API real usa `max: 5` (`apps/api/src/db.ts`), mas aqui queremos pressão de concorrência real. */
export const api = new pg.Pool({ connectionString: API_ROLE_DATABASE_URL, max: 40 });

for (const p of [owner, api]) {
  p.on('error', (err) => console.error(`[carga-m5] erro em conexão ociosa do pool: ${err.message}`));
}

export async function shutdownPools(): Promise<void> {
  await Promise.all([owner.end(), api.end()]);
}

/** Logger mínimo compatível com `FastifyBaseLogger` (só os métodos que o código de serviço chama). */
export const quietLog = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as import('fastify').FastifyBaseLogger;
