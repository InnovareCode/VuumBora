#!/usr/bin/env node
/**
 * Rodada MANUAL da varredura de antifraude (fatia A1): a mesma lógica que o trabalhador roda a cada 10
 * minutos (`src/worker.ts`), disponível para o operador rodar à mão — recuperar um período em que o
 * trabalhador ficou fora do ar, ou conferir o efeito de uma regra recém-ligada no painel sem esperar o
 * próximo tique. A lógica vive em src/services/risk-sweep-service.ts (o cabeçalho de lá explica a janela
 * idempotente e por que nenhuma contenção automática sai desta fatia).
 *
 * COMO O OPERADOR RODA (mesmo contêiner da API, dentro da imagem onde a raiz é `apps/api`):
 *   node scripts/risk-sweep.mjs
 *   node scripts/risk-sweep.mjs --now=2026-12-04T12:00:00Z   (refazer a janela de um instante passado)
 *
 * Usa DATABASE_URL (o papel restrito vuumbora_api basta — risk_rules/risk_signals/risk_cases já têm os
 * GRANTs certos pela própria 0051). Requer `dist/` construído (`npm run build`). Não imprime dado pessoal:
 * só contagens (nenhum e-mail, nome ou IP passa pelo relatório).
 * Sai com código 1 se a rodada falhar (o cron/terminal do operador mostra a falha).
 */
import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

function parseNow(argv) {
  const flag = argv.find((arg) => arg.startsWith('--now='));
  if (!flag) return undefined;
  const raw = flag.slice('--now='.length);
  const now = new Date(raw);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(raw) || Number.isNaN(now.getTime())) {
    console.error('[risk-sweep] --now deve ser um instante ISO 8601, ex.: --now=2026-12-04T12:00:00Z');
    process.exit(1);
  }
  return now;
}

function jsonLog(level) {
  return (obj) => console[level === 'warn' ? 'warn' : 'log'](JSON.stringify({ level, ...obj }));
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[risk-sweep] defina DATABASE_URL (a mesma do serviço da API).');
    process.exit(1);
  }
  const now = parseNow(process.argv.slice(2));

  let sweep;
  try {
    sweep = await import('../dist/services/risk-sweep-service.js');
  } catch {
    console.error('[risk-sweep] dist/ não encontrado: rode `npm run build` antes.');
    process.exit(1);
  }

  const log = { info: jsonLog('info'), warn: jsonLog('warn') };
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  try {
    const report = await sweep.runRiskSweep({ pool, log }, now ? { now } : {});
    console.log(`[risk-sweep] ${JSON.stringify(report)}`);
  } catch (err) {
    // Sem err.message: pode ecoar trecho da connection string.
    console.error(`[risk-sweep] falhou (${err?.code ?? err?.name ?? 'erro'}).`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

await main();
