#!/usr/bin/env node
/**
 * Anonimização do endereço de origem e destino das corridas cujos DOIS lados já excluíram a conta, passado o prazo de
 * retenção (`anonymize_old_trip_addresses` da migração 0031; decisão M5-5 do dono, 01/12/2026).
 *
 * Por que isto existe: a migração 0031 criou a função e a trava de definitividade, mas NADA a chamava. Sem este script,
 * a regra existe no banco e não acontece: em produção nenhum endereço seria anonimizado, mesmo com a migração aplicada.
 * É a mesma lacuna que `purge_fare_quotes` teve até ganhar o `purge-fare-quotes.mjs`, e por isso este arquivo é
 * deliberadamente o espelho daquele — quem souber operar um, opera o outro.
 *
 * O PRAZO NÃO ESTÁ AQUI. Ele é dado, na tabela `privacy_retention_settings` (padrão de 5 anos, o do Código de Defesa do
 * Consumidor). Se o advogado disser outro número, o operador roda um UPDATE naquela tabela — não se mexe neste script
 * nem se cria migração. Este script não escolhe o que anonimizar: só repete a função até ela não ter mais o que fazer.
 *
 * A anonimização é DEFINITIVA: o gatilho da 0031 impede que qualquer coluna de endereço volte depois de marcada, nem
 * para o dono do banco. Rodar este script não tem volta — e é esse o ponto.
 *
 * COMO O OPERADOR RODA (Easypanel, serviço `vuumbora-backend`):
 *   - agendar UM cron diário no MESMO contêiner da API, com o comando
 *       node scripts/anonymize-trip-addresses.mjs
 *     (ou `npm run trips:anonymize-addresses`, SEM `-w`: dentro da imagem a raiz é o próprio `apps/api`). No monorepo,
 *     em desenvolvimento: `npm run trips:anonymize-addresses -w @vuumbora/api`.
 *   - sugestão de horário: depois da purga de cotações, para as duas transações pesadas não disputarem o banco.
 *   - variáveis: só a `DATABASE_URL` do serviço. O papel restrito `vuumbora_api` basta (tem EXECUTE na função, que é
 *     SECURITY DEFINER); NÃO use a credencial dona.
 *   - rodar duas vezes, ou atrasar um dia, não faz mal: o que já saiu não volta e o que falta sai na próxima. Duas
 *     execuções SIMULTÂNEAS não brigam: a segunda vê a trava e desiste.
 *   - lote: `--batch=N` (1 a 50000; padrão 5000). Lote menor = transações mais curtas.
 *
 * Não imprime dado pessoal: só contagens. Não precisa de `dist/` (é só SQL). Sai com código 1 se falhar (o cron mostra).
 */
import 'dotenv/config';
import pg from 'pg';

const DEFAULT_BATCH = 5000;
/** Teto de voltas: 50 mil lotes de 5000 = 250 milhões de linhas. Passou disso, algo está errado (laço sem fim). */
const MAX_ROUNDS = 50_000;
/** Trava consultiva desta rotina (duas execuções simultâneas: a segunda desiste). Chave PRÓPRIA, não a da purga. */
const LOCK_KEY = 'vuumbora:anonymize_old_trip_addresses';

function parseBatch(argv) {
  const flag = argv.find((arg) => arg.startsWith('--batch='));
  if (!flag) return DEFAULT_BATCH;
  const raw = flag.slice('--batch='.length);
  const value = /^\d{1,5}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < 1 || value > 50_000) {
    console.error('[trips-anonymize] --batch deve ser um inteiro entre 1 e 50000.');
    process.exit(1);
  }
  return value;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[trips-anonymize] defina DATABASE_URL (a mesma do serviço da API).');
    process.exit(1);
  }
  const batch = parseBatch(process.argv.slice(2));
  const client = new pg.Client({ connectionString: databaseUrl });
  const startedAt = Date.now();
  try {
    await client.connect();
    const lock = await client.query('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [LOCK_KEY]);
    if (!lock.rows[0]?.ok) {
      console.log(JSON.stringify({ event: 'trips_anonymize_skipped', reason: 'already_running' }));
      return;
    }
    let anonymized = 0;
    let rounds = 0;
    for (;;) {
      if (rounds >= MAX_ROUNDS) throw Object.assign(new Error('max_rounds'), { code: 'max_rounds' });
      const result = await client.query('SELECT anonymize_old_trip_addresses($1) AS n', [batch]);
      const n = Number(result.rows[0]?.n ?? 0);
      rounds += 1;
      anonymized += n;
      if (n === 0) break;
    }
    console.log(JSON.stringify({ event: 'trip_addresses_anonymized', anonymized, rounds, batch, ms: Date.now() - startedAt }));
  } catch (err) {
    // Sem err.message: pode ecoar trecho da connection string.
    console.error(`[trips-anonymize] falhou (${err?.code ?? err?.name ?? 'erro'}).`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

await main();
