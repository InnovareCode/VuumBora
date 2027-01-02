/** Ponto de entrada do serviço de backup (docs/contrato-admin-backup.md). */
import { env } from './env.js';
import { logger } from './logger.js';
import { closePool, checkDatabaseConnection } from './db.js';
import { loadOrCreateServiceIdentity } from './service-identity.js';
import { publishIdentity, sendHeartbeat } from './heartbeat.js';
import { recoverOnBoot, cleanupStaleScratchDirs } from './recovery.js';
import { schedulerTick } from './scheduler.js';
import { decideMode } from './policy.js';
import { loadSettings, loadGoogleConnection, settingsFieldsOf, connectionFieldsOf } from './context.js';
import { observeSettings } from './settings-watch.js';
import { processNextRequest } from './requests.js';
import { loadTrustStore, type TrustStore } from './trust-store.js';
import type { ServiceKeyPair } from './sealed-box.js';

let stopping = false;
let legacyActive = false;

/**
 * Sinal de vida em laço PRÓPRIO: uma cópia grande segura o laço principal por minutos, e mandar o sinal
 * só entre um ciclo e outro faria o painel dizer "fora do ar" (e recusar pedidos) justamente durante a cópia.
 */
async function heartbeatLoop(): Promise<void> {
  while (!stopping) {
    try {
      await sendHeartbeat({ version: env.SERVICE_VERSION, documentsDir: env.DOCUMENTS_DIR, legacyActive });
    } catch (error) {
      logger.error('main.heartbeat_failed', { message: (error as Error).message });
    }
    await new Promise((r) => setTimeout(r, env.TICK_INTERVAL_MS));
  }
}

/** Laço próprio e curto, pelo mesmo motivo do sinal de vida: uma cópia demorada não pode adiar a configuração nova. */
async function settingsWatchLoop(identity: ServiceKeyPair, trust: TrustStore): Promise<void> {
  let failing = false;
  while (!stopping) {
    try {
      await observeSettings(identity, trust, env.BACKUPS_DIR);
      failing = false;
    } catch (error) {
      // Uma linha por queda, não uma por segundo.
      if (!failing) logger.error('main.settings_watch_failed', { message: (error as Error).message });
      failing = true;
    }
    await new Promise((r) => setTimeout(r, env.SETTINGS_WATCH_INTERVAL_MS));
  }
}

async function refreshLegacyActive(): Promise<void> {
  legacyActive = decideMode(settingsFieldsOf(await loadSettings()), connectionFieldsOf(await loadGoogleConnection())).mode === 'legacy';
}

async function waitForDatabase(): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    if (await checkDatabaseConnection()) return;
    if (stopping) throw new Error('encerrando antes de conseguir falar com o banco');
    logger.warn('main.waiting_for_database', { attempt });
    await new Promise((r) => setTimeout(r, Math.min(attempt * 1000, 10_000)));
  }
}

async function tick(identity: ServiceKeyPair & { keyId: string }, trust: TrustStore): Promise<void> {
  try {
    await refreshLegacyActive();
    await schedulerTick({ identity, trust, backupsDir: env.BACKUPS_DIR });
  } catch (error) {
    logger.error('main.scheduler_tick_failed', { message: (error as Error).message });
  }

  // Drena a fila de pedidos inteira a cada ciclo (não só um), para um lote de cliques no painel não
  // esperar vários ciclos do relógio.
  try {
    let processed = true;
    let guard = 0;
    while (processed && !stopping && guard < 50) {
      processed = await processNextRequest(identity, trust, env.BACKUPS_DIR);
      guard += 1;
    }
  } catch (error) {
    logger.error('main.requests_drain_failed', { message: (error as Error).message });
  }
}

async function main(): Promise<void> {
  logger.info('main.starting', { version: env.SERVICE_VERSION });
  await waitForDatabase();

  const identity = await loadOrCreateServiceIdentity(env.BACKUPS_DIR);
  await publishIdentity(identity);
  logger.info('main.identity_ready', { keyId: identity.keyId, generated: identity.generated });

  const trust = await loadTrustStore(env.BACKUPS_DIR, env.SIGNER_FINGERPRINT);
  logger[trust.signerFingerprint ? 'info' : 'warn']('main.trust_ready', { signerConfigured: trust.signerFingerprint !== null });

  const recovered = await recoverOnBoot();
  logger.info('main.recovery_done', recovered);

  const scratchCleaned = await cleanupStaleScratchDirs();
  if (scratchCleaned > 0) logger.warn('main.scratch_dirs_cleaned', { count: scratchCleaned });

  await refreshLegacyActive();
  void heartbeatLoop();
  void settingsWatchLoop(identity, trust);

  while (!stopping) {
    await tick(identity, trust);
    await new Promise((r) => setTimeout(r, env.TICK_INTERVAL_MS));
  }
}

function shutdown(signal: string): void {
  logger.info('main.shutting_down', { signal });
  stopping = true;
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

main()
  .catch((error) => {
    logger.error('main.fatal', { message: (error as Error).message });
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool().catch(() => undefined);
  });
