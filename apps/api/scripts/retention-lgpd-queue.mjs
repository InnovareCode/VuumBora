#!/usr/bin/env node
/**
 * Expurgo da fila LGPD e do antifraude (`pedidos`, `sinais`, `casos` — fase L5,
 * `docs/arquitetura-antifraude-e-fila-lgpd.md` §B9). Mesmo papel de
 * `scripts/retention-identity.mjs`: roda com a credencial DONA do banco (lê
 * `MIGRATION_DATABASE_URL`; só cai em `DATABASE_URL` com AVISO, porque o papel
 * restrito `vuumbora_api` não tem DELETE em `privacy_requests`/`risk_signals`/
 * `risk_cases`/`risk_holds`, 0050/0051).
 *
 * NASCE DESLIGADO: sem `--enabled`, o script roda, conecta, mede o tempo — e
 * não apaga UMA LINHA (ver `DISABLED_REPORT` em `lib/lgpd-queue-retention.ts`).
 * Ligar depende do parecer do advogado sobre o prazo de guarda (JU-12, JU-14,
 * JU-18, JU-19, JU-27) — é seguro deixar este comando num cron desde já,
 * porque desligado ele não faz nada além de confirmar que ligaria se alguém
 * decidisse.
 *
 * Uso (cron diário do Easypanel, dentro do contêiner do backend):
 *   node scripts/retention-lgpd-queue.mjs                      # desligado: relata e não apaga nada
 *   node scripts/retention-lgpd-queue.mjs --enabled \
 *        --privacy-requests-days=180 --risk-signals-days=180 --risk-cases-days=180
 *
 * Requer `dist/` construído (a lógica vive em src/lib/lgpd-queue-retention.ts).
 * Não imprime dado pessoal: só a contagem de linhas apagadas por tabela.
 */
import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

function intFlag(argv, name, fallback) {
  const flag = argv.find((arg) => arg.startsWith(`--${name}=`));
  if (!flag) return fallback;
  const value = Number(flag.slice(name.length + 3));
  if (!Number.isInteger(value) || value < 1) {
    console.error(`[retention-lgpd] --${name} deve ser um inteiro >= 1.`);
    process.exit(1);
  }
  return value;
}

async function main() {
  const owner = process.env.MIGRATION_DATABASE_URL;
  const databaseUrl = owner || process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[retention-lgpd] defina MIGRATION_DATABASE_URL (credencial dona) ou DATABASE_URL.');
    process.exit(1);
  }
  if (!owner) {
    console.warn('[retention-lgpd] AVISO: usando DATABASE_URL. Com o papel restrito o DELETE nestas tabelas falha; use a credencial dona.');
  }

  let retention;
  try {
    retention = await import('../dist/lib/lgpd-queue-retention.js');
  } catch {
    console.error('[retention-lgpd] dist/ não encontrado: rode `npm run build` antes.');
    process.exit(1);
  }

  const argv = process.argv.slice(2);
  // Interruptor mestre: só --enabled OU LGPD_QUEUE_RETENTION_ENABLED=true ligam. Qualquer outro valor
  // (ausente, vazio, "false", "0"...) mantém desligado — fail-closed na leitura do próprio flag, não só
  // na função.
  const enabled = argv.includes('--enabled') || process.env.LGPD_QUEUE_RETENTION_ENABLED === 'true';

  const policy = {
    enabled,
    // PROVISÓRIO (JU-12/14/18/19/27, §B9): 180 dias é só o valor que evita "para sempre" até o parecer —
    // revisar quando ele chegar. Só vale alguma coisa se --enabled também estiver presente.
    privacyRequestsDays: intFlag(argv, 'privacy-requests-days', 180),
    riskSignalsDays: intFlag(argv, 'risk-signals-days', 180),
    riskCasesDays: intFlag(argv, 'risk-cases-days', 180),
  };

  if (!enabled) {
    console.log('[retention-lgpd] desligado (padrão): nenhuma linha apagada. Ligar depende do parecer do advogado (JU-12/14/18/19/27) — ver docs/arquitetura-antifraude-e-fila-lgpd.md §B9.');
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const report = await retention.runLgpdQueueRetention(pool, policy);
    console.log(`[retention-lgpd] apagados: ${JSON.stringify(report)}`);
  } catch (err) {
    // Sem err.message: pode ecoar trecho da connection string.
    console.error(`[retention-lgpd] falhou (${err?.code ?? err?.name ?? 'erro'}).`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
