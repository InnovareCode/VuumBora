/**
 * Processo trabalhador (N11 do `docs/plano-m5.md`: "mesmo código,
 * `apps/api/dist/worker.js`, processo separado"). Fatia C3: fila real no
 * Postgres (`src/jobs/queue.ts`, `FOR UPDATE SKIP LOCKED`), despertar por
 * `LISTEN/NOTIFY` (`src/jobs/event-bus.ts`) e laço de execução com reentrega e
 * desligamento ordenado (`src/jobs/runner.ts`).
 *
 * C4 (`trips/**`) não precisou de handler aqui (os trabalhos `dispatch`/`search_timeout` que ela enfileira
 * só ganham handler nesta fatia). **C5 (`dispatch/**`) registra os três tipos** (`dispatch`, `expire_offer`,
 * `search_timeout`) — ver `registry.register(...)` dentro de `main()`, abaixo.
 *
 * Importa `env.js` só para confirmar o boot (DATABASE_URL etc. válidos) e usa o
 * MESMO pool de `db.js` que o servidor HTTP usa — o trabalhador não abre porta,
 * não serve `/healthz`; o sinal de vida dele para o Easypanel é o PROCESSO
 * continuar rodando (sem healthcheck HTTP configurado para este serviço — ver
 * roteiro de H0).
 */
import { checkDatabaseConnection, closePool, pool } from './db.js';
import { env } from './env.js';
import { createDispatchJobHandler, type DispatchJobDeps } from './dispatch/dispatch-job.js';
import { createExpireOfferJobHandler } from './dispatch/expire-job.js';
import { handleSearchTimeoutJob } from './dispatch/search-timeout-job.js';
import { MatrixMinuteBudget } from './dispatch/matrix.js';
import { createJobRegistry } from './jobs/registry.js';
import { runWorker } from './jobs/runner.js';
import { loadGeoConfig } from './lib/geo-config.js';
import { twoFactorConfig } from './lib/two-factor-config.js';
import { runPrivacyDeadlineAlertSweep } from './services/privacy-deadline-alert-service.js';
import { runBackupAlertSweep } from './services/backup-alert-service.js';
import { runDocumentExpiry } from './services/document-expiry-service.js';
import { runRetentionSweep, scheduleDaily } from './services/retention-sweep-service.js';
import { runRiskSweep } from './services/risk-sweep-service.js';
import { createSmtpMailer } from './services/mailer.js';
import { GEO_CITY_CODE } from './services/geo-service.js';

/**
 * O MESMO Mapbox (token/perfil) de `app.ts#geoSetupFromEnv`, lido aqui de novo porque o trabalhador é um
 * PROCESSO separado (sem acesso ao que o servidor HTTP montou). `null` = sem token configurado: toda
 * estimativa do despacho cai para haversine (`dispatch-job.ts`), nunca derruba o boot.
 */
function dispatchJobDepsFromEnv(): DispatchJobDeps {
  const { config, problems } = loadGeoConfig();
  if (problems.length > 0) console.warn(`[worker] geo_config_problems: ${problems.join('; ')}`);
  if (!config.mapboxToken) {
    console.warn('[worker] MAPBOX_SERVER_TOKEN ausente — despacho usa só a estimativa por haversine (N7).');
    return { cityCode: GEO_CITY_CODE, matrix: null };
  }
  return {
    cityCode: GEO_CITY_CODE,
    matrix: {
      token: config.mapboxToken,
      profile: config.directionsProfile,
      timeoutMs: env.DISPATCH_MATRIX_TIMEOUT_MS,
      budget: new MatrixMinuteBudget(env.DISPATCH_MATRIX_PER_MINUTE),
    },
  };
}

const POLL_INTERVAL_MS = 5_000;
const HEARTBEAT_MS = 60_000;
/** Diário (L0, §B3): nenhum pedido LGPD tem prazo em horas, então uma volta por dia basta. */
const PRIVACY_DEADLINE_ALERT_INTERVAL_MS = 24 * 60 * 60 * 1_000;
/** A cada 10 minutos (A1, §A5): atraso de minutos é aceitável — nenhuma ação desta fatia é imediata. */
const RISK_SWEEP_INTERVAL_MS = 10 * 60 * 1_000;
/** A cada 10 minutos (docs/contrato-admin-backup.md, §"E-mails"): mesma cadência da varredura de antifraude. */
const BACKUP_ALERT_INTERVAL_MS = 10 * 60 * 1_000;

/** 04:00 em Natal, fora do pico. */
const RETENTION_HOUR_UTC = 7;
/** 09:00 em Natal: manda e-mail, então em hora de gente acordada. */
const DOCUMENT_EXPIRY_HOUR_UTC = 12;

const privacyAlertLog = {
  info: (obj: Record<string, unknown>) => console.log(`[worker] ${JSON.stringify(obj)}`),
  warn: (obj: Record<string, unknown>) => console.warn(`[worker] ${JSON.stringify(obj)}`),
};

/** Mesmo mailer do servidor HTTP (`app.ts#buildApp`): config efetiva (painel > ambiente) lida a cada envio. */
function runPrivacyDeadlineAlertOnce(): void {
  const mail = createSmtpMailer({ pool, encryptionKey: twoFactorConfig.encryptionKey });
  runPrivacyDeadlineAlertSweep({ pool, mailer: mail, log: privacyAlertLog }).catch((err) => {
    console.error(`[worker] alerta de prazo LGPD falhou: ${err instanceof Error ? err.message : String(err)}`);
  });
}

/** Mesma trava consultiva de `document-expiry`/`privacy-deadline-alert`: dois trabalhadores nunca varrem juntos. */
function runRiskSweepOnce(): void {
  runRiskSweep({ pool, log: privacyAlertLog }).catch((err) => {
    console.error(`[worker] varredura de antifraude falhou: ${err instanceof Error ? err.message : String(err)}`);
  });
}

/** E-mails de alerta do backup (docs/contrato-admin-backup.md, §"E-mails"). Mesmo mailer do servidor HTTP. */
function runBackupAlertOnce(): void {
  const mail = createSmtpMailer({ pool, encryptionKey: twoFactorConfig.encryptionKey });
  runBackupAlertSweep({ pool, mailer: mail, log: privacyAlertLog }).catch((err) => {
    console.error(`[worker] alerta de backup falhou: ${err instanceof Error ? err.message : String(err)}`);
  });
}

function runRetentionSweepOnce(): void {
  // Cada limpeza já registra a própria falha; a rodada em si não rejeita.
  void runRetentionSweep({ pool, log: privacyAlertLog });
}

function runDocumentExpiryOnce(): void {
  const mailer = createSmtpMailer({ pool, encryptionKey: twoFactorConfig.encryptionKey });
  runDocumentExpiry({ pool, mailer, log: privacyAlertLog }).catch((err) => {
    console.error(`[worker] vencimento de documentos falhou: ${err instanceof Error ? err.message : String(err)}`);
  });
}

async function main(): Promise<void> {
  const ok = await checkDatabaseConnection();
  if (!ok) {
    console.error('[worker] não conseguiu falar com o banco no boot — encerrando (o Easypanel reinicia).');
    await closePool().catch(() => undefined);
    process.exit(1);
  }

  const registry = createJobRegistry();
  registry.register('dispatch', createDispatchJobHandler(dispatchJobDepsFromEnv()));
  registry.register('expire_offer', createExpireOfferJobHandler({ cityCode: GEO_CITY_CODE }));
  registry.register('search_timeout', handleSearchTimeoutJob);

  console.log(`[worker] no ar (NODE_ENV=${env.NODE_ENV}).`);

  const handle = runWorker({
    pool,
    databaseUrl: env.DATABASE_URL,
    registry,
    pollIntervalMs: POLL_INTERVAL_MS,
  });

  const heartbeat = setInterval(() => {
    console.log(`[worker] heartbeat ${new Date().toISOString()}`);
  }, HEARTBEAT_MS);

  // Roda uma vez no boot (não espera 24h pelo primeiro alerta) e depois a cada volta do dia.
  runPrivacyDeadlineAlertOnce();
  const privacyDeadlineAlert = setInterval(runPrivacyDeadlineAlertOnce, PRIVACY_DEADLINE_ALERT_INTERVAL_MS);

  // Idem para a varredura de antifraude (A1): roda uma vez no boot e depois a cada 10 minutos.
  runRiskSweepOnce();
  const riskSweep = setInterval(runRiskSweepOnce, RISK_SWEEP_INTERVAL_MS);

  // Idem para os alertas de backup: roda uma vez no boot e depois a cada 10 minutos.
  runBackupAlertOnce();
  const backupAlert = setInterval(runBackupAlertOnce, BACKUP_ALERT_INTERVAL_MS);

  // Limpezas: no boot também, para um dia com o trabalhador parado não ficar para trás (repetir não faz mal).
  runRetentionSweepOnce();
  const stopRetention = scheduleDaily(RETENTION_HOUR_UTC, runRetentionSweepOnce);
  // Vencimento de documentos só na hora marcada: rodar de novo no mesmo dia repetiria o e-mail a cada reinício.
  const stopDocumentExpiry = scheduleDaily(DOCUMENT_EXPIRY_HOUR_UTC, runDocumentExpiryOnce);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[worker] recebido ${signal}, encerrando...`);
    clearInterval(heartbeat);
    clearInterval(privacyDeadlineAlert);
    clearInterval(riskSweep);
    clearInterval(backupAlert);
    stopRetention();
    stopDocumentExpiry();
    await handle.stop();
    await closePool();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main();
