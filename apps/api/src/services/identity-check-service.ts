/**
 * Selfie de conferência do motorista (docs/contrato-foto-motorista.md): impede que outra pessoa dirija com a conta de um
 * motorista aprovado. O pedido nasce ao ficar online (rotina) ou do aviso do passageiro; quem compara é uma pessoa da equipe.
 */
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { DocumentStorage } from '../lib/document-storage.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import * as reviews from '../repositories/document-review-repository.js';
import * as repo from '../repositories/identity-check-repository.js';
import { suspendWithClient, type AdminActor } from './document-review-service.js';

export const SELFIE_MAX_SIZE_BYTES = 2 * 1024 * 1024;
const QUEUE_LIMIT = 50;
const SUSPENSION_REASON = 'Selfie de conferência: outra pessoa estava usando a conta.';

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// ==================================================================== motorista

export interface SelfieUploadInput {
  readonly sizeBytes: number;
  readonly sha256: string;
}

export type SelfieUploadOutcome =
  | { readonly kind: 'ok'; readonly checkId: string; readonly uploadUrl: string; readonly headers: Readonly<Record<string, string>>; readonly expiresAt: Date }
  | { readonly kind: 'selfie_not_required' };

export async function requestSelfieUpload(pool: Pool, driverId: string, input: SelfieUploadInput, storage: DocumentStorage, ttlSeconds: number): Promise<SelfieUploadOutcome> {
  const outcome = await inTransaction(pool, async (client) => {
    const check = await repo.findOpenCheck(client, driverId, true);
    if (!check) return null;
    const storageKey = `driver-docs/${driverId}/selfie-${randomUUID()}.jpg`;
    const signed = await storage.presignUpload({ key: storageKey, contentType: 'image/jpeg', sizeBytes: input.sizeBytes, sha256Hex: input.sha256, ttlSeconds });
    await repo.setCheckUpload(client, check.id, { storageKey, ...input });
    return { checkId: check.id, previousKey: check.storage_key, signed };
  });
  if (!outcome) return { kind: 'selfie_not_required' };
  // Tentativa anterior abandonada: o banco já não aponta para ela.
  if (outcome.previousKey) await storage.remove(outcome.previousKey).catch(() => undefined);
  return { kind: 'ok', checkId: outcome.checkId, uploadUrl: outcome.signed.url, headers: outcome.signed.headers, expiresAt: outcome.signed.expiresAt };
}

export type SelfieSubmitOutcome = { readonly kind: 'ok' } | { readonly kind: 'not_found' | 'upload_missing' };

/** Repetir depois de enviada responde o mesmo 200. */
export async function submitSelfie(pool: Pool, driverId: string, checkId: string, storage: DocumentStorage): Promise<SelfieSubmitOutcome> {
  const check = await repo.findCheck(pool, checkId);
  if (!check || check.driver_id !== driverId || check.status === 'withdrawn') return { kind: 'not_found' };
  if (check.status !== 'requested') return { kind: 'ok' };
  if (!check.storage_key) return { kind: 'upload_missing' };
  const stored = await storage.inspect(check.storage_key);
  if (!stored || stored.sizeBytes !== check.size_bytes || stored.sha256Hex !== check.sha256) return { kind: 'upload_missing' };
  return (await repo.markCheckSubmitted(pool, checkId, check.storage_key)) ? { kind: 'ok' } : { kind: 'upload_missing' };
}

// ==================================================================== painel

export interface IdentityCheckQueueItem {
  readonly checkId: string;
  readonly driverId: string;
  readonly driverName: string;
  readonly reason: repo.IdentityCheckReason;
  readonly submittedAt: string;
}

export async function listQueue(pool: Pool, actor: AdminActor): Promise<readonly IdentityCheckQueueItem[]> {
  const rows = await repo.listSubmittedChecks(pool, QUEUE_LIMIT);
  await insertAuditLog(pool, {
    adminId: actor.adminId, action: 'identity_check.listed', targetType: 'driver_identity_check', targetId: null, after: { resultCount: rows.length }, ipAddress: actor.ipAddress,
  });
  return rows.map((row) => ({ checkId: row.id, driverId: row.driver_id, driverName: row.full_name, reason: row.reason, submittedAt: row.submitted_at.toISOString() }));
}

export type ViewOutcome =
  | { readonly kind: 'ok'; readonly view: { readonly selfieUrl: string; readonly photoUrl: string | null; readonly expiresAt: string } }
  | { readonly kind: 'not_found' };

export async function view(pool: Pool, checkId: string, actor: AdminActor, storage: DocumentStorage, ttlSeconds: number): Promise<ViewOutcome> {
  const check = await repo.findCheck(pool, checkId);
  if (!check || check.status !== 'submitted' || !check.storage_key) return { kind: 'not_found' };
  // A trilha vem antes da URL, como nos documentos (N5).
  await insertAuditLog(pool, {
    adminId: actor.adminId, action: 'identity_check.viewed', targetType: 'driver_identity_check', targetId: checkId, after: { driverId: check.driver_id }, ipAddress: actor.ipAddress,
  });
  const photoKey = await repo.approvedPhotoKey(pool, check.driver_id);
  const selfie = await storage.presignView({ key: check.storage_key, ttlSeconds });
  const photo = photoKey ? await storage.presignView({ key: photoKey, ttlSeconds }) : null;
  return { kind: 'ok', view: { selfieUrl: selfie.url, photoUrl: photo?.url ?? null, expiresAt: selfie.expiresAt.toISOString() } };
}

export type DecideOutcome =
  | { readonly kind: 'ok'; readonly decision: { readonly checkId: string; readonly decision: repo.IdentityCheckDecision } }
  | { readonly kind: 'not_found' | 'invalid_transition' | 'own_registration' };

/** A mesma decisão repetida devolve o mesmo resultado; outra decisão sobre o que já foi decidido é `invalid_transition`. */
export async function decide(
  pool: Pool, checkId: string, decision: repo.IdentityCheckDecision, actor: AdminActor, idempotencyKey: string, storage: DocumentStorage | null,
): Promise<DecideOutcome> {
  const outcome = await recordDecision(pool, checkId, decision, actor, idempotencyKey);
  // O rosto sai do disco já na decisão, menos a prova de "outra pessoa". Falhou aqui, a limpeza de hora em hora repete.
  if (outcome.kind === 'ok' && decision !== 'different_person' && storage) {
    const key = (await repo.findCheck(pool, checkId))?.storage_key;
    if (key) await storage.remove(key).then(() => repo.forgetSelfieFile(pool, checkId, key)).catch(() => undefined);
  }
  return outcome;
}

async function recordDecision(pool: Pool, checkId: string, decision: repo.IdentityCheckDecision, actor: AdminActor, idempotencyKey: string): Promise<DecideOutcome> {
  return inTransaction<DecideOutcome>(pool, async (client) => {
    const found = await repo.findCheck(client, checkId);
    if (!found) return { kind: 'not_found' };
    // Motorista antes da conferência: a mesma ordem de trava da suspensão e da exclusão de conta.
    const driver = await reviews.lockDriverState(client, found.driver_id);
    const check = await repo.findCheck(client, checkId, true);
    if (!driver || !check || check.status === 'withdrawn' || check.status === 'requested') return { kind: 'not_found' };
    if (await reviews.isSameEmail(client, actor.adminId, driver.email)) return { kind: 'own_registration' };
    const done: DecideOutcome = { kind: 'ok', decision: { checkId, decision } };
    if (check.status === decision) return done;
    if (check.status !== 'submitted') return { kind: 'invalid_transition' };

    await repo.decideCheck(client, checkId, decision, actor.adminId);
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'identity_check.decided', targetType: 'driver_identity_check', targetId: checkId,
      before: { status: 'submitted' }, after: { driverId: check.driver_id, decision, reason: check.reason, idempotencyKey }, ipAddress: actor.ipAddress,
    });
    if (decision === 'unclear') {
      await repo.openCheck(client, check.driver_id, check.reason, check.trip_id);
      await forceOfflineForSelfie(client, check.driver_id);
    }
    if (decision === 'different_person') await suspendWithClient(client, check.driver_id, SUSPENSION_REASON, actor, idempotencyKey);
    return done;
  });
}

// ==================================================================== comum

/** Fora do ar até a selfie: sem isto, quem está com a conta de outro seguiria recebendo corridas até desligar sozinho. */
async function forceOfflineForSelfie(client: PoolClient, driverId: string): Promise<void> {
  await client.query(`UPDATE driver_online_state SET online = FALSE, offline_reason = 'selfie_required' WHERE driver_id = $1 AND online`, [driverId]);
}

/**
 * O passageiro disse que não é o motorista da foto. A corrida em andamento segue; corrida nova, só depois da selfie. O mesmo
 * passageiro contra o mesmo motorista só tem este efeito uma vez a cada 30 dias (o aviso à equipe sai sempre): sem isto,
 * pedir corridas e avisar em todas bastaria para derrubar alguém do trabalho. Chamar ANTES de gravar o aviso novo.
 */
export async function requireSelfieAfterReport(client: PoolClient, driverId: string, tripId: string, passengerId: string): Promise<void> {
  if (await repo.hasRecentReport(client, passengerId, driverId)) return;
  await repo.openCheck(client, driverId, 'passenger_report', tripId);
  await forceOfflineForSelfie(client, driverId);
}

/** Apaga os arquivos que já cumpriram a função, e a foto de quem excluiu a conta. Falhou, tenta de novo na próxima volta. */
export async function purgeSelfieFiles(pool: Pool, storage: DocumentStorage, log: { warn(obj: Record<string, unknown>): void }): Promise<void> {
  for (const row of await repo.listDisposableSelfies(pool, 200)) {
    try {
      await storage.remove(row.storage_key);
      await repo.forgetSelfieFile(pool, row.id, row.storage_key);
    } catch (err) {
      log.warn({ event: 'selfie_purge_failed', ...describeErrorForLog(err) });
    }
  }
  for (const key of await repo.listWithdrawnPhotoKeys(pool)) await storage.remove(key);
}
