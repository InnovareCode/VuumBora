/**
 * Fase L2 da fila LGPD (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B5/§B6/§B7, LG4/LG5): monta o
 * pacote de dados do titular e entrega por link de uso único.
 *
 *   `fulfilExport`  — `POST /v1/admin/privacy/requests/:id/fulfil/export` (papel `dono`, step-up SEMPRE,
 *                     `Idempotency-Key` obrigatória). Nunca devolve o token: ele só existe na caixa de
 *                     entrada do titular (§B7 — "sessão roubada = exfiltrar dado pessoal de qualquer
 *                     pessoa" é a razão do step-up; devolver o token no corpo furaria essa defesa).
 *   `viewExport`    — `GET /v1/privacy/exports/:token` (pública, sem sessão). Gera o JSON NA HORA e marca
 *                     o uso ATOMICAMENTE (`claimExportToken`): LG4 (usado/vencido/inventado = mesma
 *                     resposta) e a concorrência de "duas abas clicando o mesmo link" resolvida pelo
 *                     `UPDATE ... RETURNING` da camada de dados, não aqui.
 *
 * LG1 continua valendo aqui: `fulfilExport` recusa com `identity_not_verified` se `identityStatus !==
 * 'verified'` — o mesmo portão de `correctSubject` (L3), nunca reimplementado, lido direto da linha
 * travada (`lockRequestById`).
 */
import type { Pool, PoolClient } from 'pg';
import { EXPORT_TOKEN_TTL_DAYS, TERMINAL_STATUSES } from '../domain/privacy-request.js';
import type { AdminUser } from '../domain/admin.js';
import type { StepUpInput } from '../domain/step-up.js';
import type { PrivacyExportConfig } from '../lib/privacy-export-config.js';
import { exportDownloadUrl } from '../lib/privacy-export-config.js';
import { newOpaqueToken, sha256Hex } from '../lib/token-crypto.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import { insertAccessLog } from '../repositories/identity-repository.js';
import * as exportRepo from '../repositories/privacy-export-repository.js';
import * as repo from '../repositories/privacy-request-repository.js';
import { deliverPrivacyExportLink, type MailDeps } from './code-delivery.js';
import type { SettingsContext, StepUpFailure } from './admin-operations-settings-service.js';
import { verifyStepUp, type StepUpOutcome } from './admin-two-factor-service.js';
import type { AdminActor } from './privacy-request-service.js';

export type { SettingsContext, StepUpFailure };

function runStepUp(pool: Pool, admin: AdminUser, stepUp: StepUpInput, context: SettingsContext): Promise<StepUpOutcome> {
  if (!context.twoFactor) return Promise.resolve({ kind: 'two_factor_unavailable' });
  return verifyStepUp(pool, admin, stepUp, { ipAddress: context.ipAddress }, context.twoFactor, 'privacy_request.export_sent');
}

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

class Abort<T> {
  constructor(readonly result: T) {}
}

async function attempt<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  try {
    return await inTransaction(pool, work);
  } catch (err) {
    if (err instanceof Abort) return err.result as T;
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// POST /privacy/requests/:id/fulfil/export
// ---------------------------------------------------------------------------------------------------------------------

export type FulfilExportOutcome =
  | { readonly kind: 'ok'; readonly emailSent: boolean; readonly expiresAt: string }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  | { readonly kind: 'not_found' | 'request_closed' | 'subject_not_linked' | 'identity_not_verified' | 'request_conflict' | 'unavailable' };

interface Prepared {
  readonly requestId: string;
  readonly subjectKind: 'account' | 'driver_application' | 'waitlist';
  readonly subjectId: string;
}

/**
 * Diferente de `risk-case-service.ts#replayOrConflict` (que compara "mesma chave, MESMO conteúdo" contra
 * "mesma chave, outro conteúdo = `idempotency_key_reused`"): aqui o corpo é só o `stepUp` (segredo, nunca
 * comparável/logável), não há um campo de negócio para divergir. Por isso a regra é mais simples: mesma
 * chave = replay (devolve a resposta de quando mandou de fato, sem mintar outro token nem outro e-mail);
 * qualquer outra chave (inclusive a primeira) = execução nova, com token e e-mail novos — mesmo sentido de
 * `sendIdentityCode`/`identity_code_sent` (reenviar É a ação, não um erro).
 */
function replayOf(last: exportRepo.LastExportAudit | null, idempotencyKey: string): { readonly kind: 'ok'; readonly emailSent: boolean; readonly expiresAt: string } | null {
  if (!last || last.idempotencyKey !== idempotencyKey || !last.expiresAt) return null;
  return { kind: 'ok', emailSent: last.emailSent, expiresAt: last.expiresAt };
}

/**
 * Ordem: 404 → `request_closed` (ciclo já terminou) → `subject_not_linked` (`unidentified`) →
 * `identity_not_verified` (LG1, regra que não se negocia) → step-up (fora da transação de dado, mas
 * DEPOIS das checagens de forma — mesma ordem de `admin-fare-service.ts#createFareTable`) → replay pela
 * `Idempotency-Key` → minta o token, grave as DUAS trilhas, comite → manda o e-mail (SÓ depois do commit,
 * mesmo cuidado de `sendIdentityCode`).
 *
 * Nunca muda `privacy_requests.status` nem `version` (mesmo precedente de `correctSubject`): exportar não
 * é uma transição de ciclo de vida, é uma execução — fechar o pedido continua sendo `POST .../close`
 * (fora desta fatia).
 */
export async function fulfilExport(
  pool: Pool,
  requestId: string,
  input: { readonly stepUp: StepUpInput },
  actor: AdminActor,
  admin: AdminUser,
  idempotencyKey: string,
  context: SettingsContext,
  exportConfig: PrivacyExportConfig | null,
  mail: MailDeps,
): Promise<FulfilExportOutcome> {
  const prepared = await attempt<Prepared | FulfilExportOutcome>(pool, async (client) => {
    const row = await repo.lockRequestById(client, requestId);
    if (!row) throw new Abort({ kind: 'not_found' as const });
    if (TERMINAL_STATUSES.includes(row.status)) throw new Abort({ kind: 'request_closed' as const });
    if (row.subjectKind === 'unidentified') throw new Abort({ kind: 'subject_not_linked' as const });
    if (row.identityStatus !== 'verified') throw new Abort({ kind: 'identity_not_verified' as const });
    return { requestId, subjectKind: row.subjectKind as Prepared['subjectKind'], subjectId: (row.subjectAccountId ?? row.subjectApplicationId ?? row.subjectWaitlistId)! };
  });
  if (!('subjectKind' in prepared)) return prepared;

  const gate = await runStepUp(pool, admin, input.stepUp, context);
  if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };
  if (!exportConfig) return { kind: 'unavailable' };

  const token = newOpaqueToken();
  const tokenHash = sha256Hex(token);
  const expiresAtMs = Date.now() + EXPORT_TOKEN_TTL_DAYS * 86_400_000;

  const outcome = await attempt<{ readonly kind: 'ready'; readonly to: string; readonly fullName: string; readonly expiresAt: string } | FulfilExportOutcome>(pool, async (client) => {
    // Mesma reconferência de `privacy-deletion-service.ts`, e aqui ela pesa mais: o step-up roda fora de
    // transação, e se outro admin re-vinculou o pedido a OUTRO titular nesse meio-tempo, mandar o pacote
    // assim mesmo é entregar dado pessoal de alguém à pessoa errada. Retravar também serializa duas abas.
    const current = await repo.lockRequestById(client, requestId);
    if (!current) throw new Abort({ kind: 'not_found' as const });
    if (TERMINAL_STATUSES.includes(current.status)) throw new Abort({ kind: 'request_closed' as const });
    if (current.identityStatus !== 'verified') throw new Abort({ kind: 'identity_not_verified' as const });
    const currentSubjectId = current.subjectAccountId ?? current.subjectApplicationId ?? current.subjectWaitlistId;
    if (current.subjectKind !== prepared.subjectKind || currentSubjectId !== prepared.subjectId) {
      throw new Abort({ kind: 'request_conflict' as const });
    }

    const last = await exportRepo.lastExportAudit(client, requestId);
    const replay = replayOf(last, idempotencyKey);
    if (replay) throw new Abort(replay);

    const contact = await contactFor(client, prepared.subjectKind, prepared.subjectId);
    if (!contact) throw new Error(`privacy_requests: sujeito ${prepared.subjectKind}/${prepared.subjectId} não existe mais`);

    const created = await exportRepo.insertExportToken(client, { requestId, tokenHash, expiresAtMs });
    await repo.insertEvent(client, {
      requestId, kind: 'export_sent', fromStatus: null, toStatus: null, adminId: actor.adminId, actor: 'admin', note: null,
    });
    await insertAuditLog(client, {
      adminId: actor.adminId, action: 'privacy_request.export_sent', targetType: 'privacy_request', targetId: requestId,
      // Nunca o token (LG4/LG5) — só o que permite decidir replay e o que a resposta HTTP repete.
      after: { expiresAt: created.expiresAt, idempotencyKey, emailSent: true },
      ipAddress: actor.ipAddress,
    });
    return { kind: 'ready', to: contact.email, fullName: contact.fullName, expiresAt: created.expiresAt };
  });
  if (outcome.kind !== 'ready') return outcome;

  const emailSent = await deliverPrivacyExportLink(mail, {
    to: outcome.to, fullName: outcome.fullName, url: exportDownloadUrl(exportConfig, token), expiresInDays: EXPORT_TOKEN_TTL_DAYS,
  });
  // O e-mail falhou DEPOIS do commit: a trilha já registrou `emailSent: true` (a intenção), e não há como
  // corrigi-la sem reabrir a transação (mesmo risco de `confirmIdentity`/`consumeEmailCode` em sentido
  // inverso) — o contrato HTTP é honesto sobre a falha real (`emailSent: false`), só a auditoria atrasada
  // registra "true" até a próxima leitura. Mesma decisão de `sendIdentityCode`, documentada aqui de novo
  // porque esta é a primeira vez que o CAMPO da auditoria também carrega esse otimismo.
  return { kind: 'ok', emailSent, expiresAt: outcome.expiresAt };
}

async function contactFor(client: PoolClient, subjectKind: Prepared['subjectKind'], subjectId: string): Promise<{ readonly email: string; readonly fullName: string } | null> {
  if (subjectKind === 'account') return repo.findAccountContactById(client, subjectId);
  if (subjectKind === 'driver_application') return exportRepo.findDriverApplicationContact(client, subjectId);
  return exportRepo.findWaitlistContact(client, subjectId);
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /v1/privacy/exports/:token (pública)
// ---------------------------------------------------------------------------------------------------------------------

export interface ExportAccountDriverExtra extends exportRepo.ExportDriverProfile {
  readonly vehicles: readonly exportRepo.ExportVehicle[];
  readonly documents: readonly exportRepo.ExportDriverDocument[];
}

export interface ExportAccountSubject extends exportRepo.ExportAccountProfile {
  readonly kind: 'account';
  readonly consents: readonly exportRepo.ExportConsent[];
  readonly devices: readonly exportRepo.ExportDevice[];
  readonly trips: readonly exportRepo.ExportTrip[];
  readonly ratingsGiven: readonly exportRepo.ExportRatingGiven[];
  readonly favoriteDriverId?: string;
  readonly savedPlaces: readonly exportRepo.ExportSavedPlace[];
  readonly driver?: ExportAccountDriverExtra;
}

export type ExportSubject =
  | ExportAccountSubject
  | ({ readonly kind: 'driver_application' } & exportRepo.ExportDriverApplication)
  | ({ readonly kind: 'waitlist' } & exportRepo.ExportWaitlistSignup);

export interface ExportPackage {
  readonly protocol: string;
  readonly generatedAt: string;
  readonly subject: ExportSubject;
}

export type ViewExportOutcome = { readonly kind: 'ok'; readonly pkg: ExportPackage; readonly accountId: string | null } | { readonly kind: 'not_found' };

export interface ViewExportContext {
  readonly ipHash: string | null;
  readonly userAgentFamily: string;
  readonly requestId: string;
}

/**
 * LG4: token usado, vencido ou inventado — as TRÊS mesma resposta (`claimExportToken` já devolve `null`
 * para as três, indistinguível). Nada é lido do banco antes de reivindicar o token: só depois de saber
 * que ESTE clique venceu a corrida é que o pacote é montado — assim um atacante testando tokens nunca
 * aprende, pela demora da resposta, se "quase achou" um token válido mas vencido.
 *
 * `access_log` (migração 0054, `privacy_export_downloaded`) só grava depois do CLAIM ter vencido — é a
 * trilha de "este link foi efetivamente usado", não de "alguém tentou". `admin_id`/sessão não existem
 * aqui (ninguém autenticado clicou): por isso vai para `access_log`, nunca `admin_audit_log`/
 * `privacy_request_events` (mesmo raciocínio de `driver_application_linked`, 0024).
 */
export async function viewExport(pool: Pool, token: string, context: ViewExportContext): Promise<ViewExportOutcome> {
  const tokenHash = sha256Hex(token);
  const claimed = await exportRepo.claimExportToken(pool, tokenHash);
  if (!claimed) return { kind: 'not_found' };

  const row = await repo.findRequestById(pool, claimed.requestId);
  if (!row) return { kind: 'not_found' }; // defensivo: o pedido nunca é apagado (sem DELETE na matriz), não é caminho esperado.

  await insertAccessLog(pool, {
    event: 'privacy_export_downloaded',
    accountId: row.subjectKind === 'account' ? row.subjectAccountId : null,
    deviceId: null, ipHash: context.ipHash, userAgentFamily: context.userAgentFamily, requestId: context.requestId,
  });

  const generatedAt = new Date().toISOString();
  if (row.subjectKind === 'account' && row.subjectAccountId) {
    const accountId = row.subjectAccountId;
    const account = await exportRepo.findAccountForExport(pool, accountId);
    if (!account) return { kind: 'not_found' };
    const [consents, devices, trips, ratingsGiven, favorite, savedPlaces] = await Promise.all([
      exportRepo.findConsentsForExport(pool, accountId),
      exportRepo.findDevicesForExport(pool, accountId),
      exportRepo.findTripsForExport(pool, accountId),
      exportRepo.findRatingsGivenForExport(pool, accountId),
      account.accountType === 'passenger' ? exportRepo.findFavoriteDriverForExport(pool, accountId) : Promise.resolve(null),
      exportRepo.findSavedPlacesForExport(pool, accountId),
    ]);
    let driver: ExportAccountDriverExtra | undefined;
    if (account.accountType === 'driver') {
      const profile = await exportRepo.findDriverProfileForExport(pool, accountId);
      if (profile) {
        const [vehicles, documents] = await Promise.all([
          exportRepo.findVehiclesForExport(pool, accountId),
          exportRepo.findDriverDocumentsForExport(pool, accountId),
        ]);
        driver = { ...profile, vehicles, documents };
      }
    }
    return {
      kind: 'ok',
      accountId,
      pkg: {
        protocol: row.protocol, generatedAt,
        subject: {
          kind: 'account', ...account, consents, devices, trips, ratingsGiven, savedPlaces,
          ...(favorite ? { favoriteDriverId: favorite.driverId } : {}),
          ...(driver ? { driver } : {}),
        },
      },
    };
  }

  if (row.subjectKind === 'driver_application' && row.subjectApplicationId) {
    const application = await exportRepo.findDriverApplicationForExport(pool, row.subjectApplicationId);
    if (!application) return { kind: 'not_found' };
    return { kind: 'ok', accountId: null, pkg: { protocol: row.protocol, generatedAt, subject: { kind: 'driver_application', ...application } } };
  }

  if (row.subjectKind === 'waitlist' && row.subjectWaitlistId) {
    const signup = await exportRepo.findWaitlistSignupForExport(pool, row.subjectWaitlistId);
    if (!signup) return { kind: 'not_found' };
    return { kind: 'ok', accountId: null, pkg: { protocol: row.protocol, generatedAt, subject: { kind: 'waitlist', ...signup } } };
  }

  // `unidentified` nunca deveria ter recebido um token (fulfilExport recusa antes) — defensivo, não um caminho esperado.
  return { kind: 'not_found' };
}
