/**
 * Processo trabalhador (N11 do `docs/plano-m5.md`: "mesmo código,
 * `apps/api/dist/worker.js`, processo separado"). A fatia H0 pede este
 * serviço no ar em homologação; a fila de verdade (tabela `jobs`,
 * `FOR UPDATE SKIP LOCKED`, despertar por `LISTEN/NOTIFY`) é da fatia C3,
 * que depende da migração 0027 (C1) — nenhuma das duas existe ainda.
 *
 * Este arquivo é o ESQUELETO que H0 precisa: sobe, confirma que fala com o
 * MESMO banco da API, fica vivo com heartbeat, encerra de forma ordenada.
 * Quando C3 nascer, o laço de trabalho entra dentro de `main()` — nenhuma
 * peça de infra muda (mesma imagem, mesmo Dockerfile, só o `CMD`:
 * `node dist/worker.js` em vez de `node dist/server.js`).
 *
 * Importa `env.js` só para confirmar o boot (DATABASE_URL etc. válidos) —
 * o trabalhador não abre porta HTTP, não serve `/healthz`. O sinal de vida
 * dele para o Easypanel é o PROCESSO continuar rodando (sem healthcheck
 * HTTP configurado para este serviço — ver roteiro de H0).
 */
import { checkDatabaseConnection, closePool } from './db.js';
import { env } from './env.js';

const HEARTBEAT_MS = 60_000;

async function main(): Promise<void> {
  const ok = await checkDatabaseConnection();
  if (!ok) {
    console.error('[worker] não conseguiu falar com o banco no boot — encerrando (o Easypanel reinicia).');
    await closePool().catch(() => undefined);
    process.exit(1);
  }

  console.log(`[worker] no ar (NODE_ENV=${env.NODE_ENV}). Fila real ainda não existe (fatia C3) — só heartbeat por enquanto.`);

  const heartbeat = setInterval(() => {
    console.log(`[worker] heartbeat ${new Date().toISOString()}`);
  }, HEARTBEAT_MS);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker] recebido ${signal}, encerrando...`);
    clearInterval(heartbeat);
    await closePool();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main();
