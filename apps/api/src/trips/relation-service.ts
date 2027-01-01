/**
 * Lógica de negócio de favorito, avaliação, SOS e link compartilhado (M5, fatia C11+C12 —
 * `docs/plano-m5.md` §8/§9, migração 0029). Camadas: rota (`relation-route.ts`, validação de forma) →
 * este serviço (regra + transação) → `relation-repository.ts` (SQL das 4 tabelas novas) +
 * `repository.ts` (núcleo de `trips`, reaproveitado — nenhuma consulta a `trips` fica duplicada aqui).
 *
 * A REGRA fica no gatilho do banco (0029) — este serviço traduz `err.constraint` para o `kind` do
 * contrato (`packages/api-client/src/{trip,passenger}/types.ts`), no mesmo padrão de SAVEPOINT que
 * `passenger-service.ts#requestTrip` já usa para um `23505`/`23514` ESPERADO não poluir a transação
 * (achado da fatia C4: sem o SAVEPOINT, um conflito esperado vaza como `503` em vez do `409` certo).
 */
import { randomBytes } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { findDriverPresence } from '../dispatch/repository.js';
import type { MailPort } from '../lib/mail-port.js';
import { runInBackground } from '../lib/background-tasks.js';
import { renderMailHtml } from '../lib/mail-template.js';
import { describeErrorForLog } from '../lib/safe-error.js';
import { listActiveAdminEmailsByRole } from '../repositories/admin-user-repository.js';
import { firstNameOf } from './mapping.js';
import { cleanMessageText } from './message-service.js';
import {
  clearFavoriteDriver as clearFavoriteDriverRow,
  findFavoriteDriver,
  findTripIdByShareToken,
  insertOrGetShareLink,
  findDriverMismatchAlert,
  insertSafetyAlert,
  insertTripRating,
  upsertFavoriteDriver as upsertFavoriteDriverRow,
  type PgError,
  type SafetyAlertKind,
} from './relation-repository.js';
import { findDriverSummaryForTripVehicle, getTripById, TERMINAL_STATUSES } from './repository.js';
import { requireSelfieAfterReport } from '../services/identity-check-service.js';
import { IdempotencyKeyReusedError, withIdempotency } from './idempotency.js';
import type { TripStatus } from './types.js';

export interface RelationServiceDeps {
  readonly pool: Pool;
  /** D-15: aviso por e-mail quando o SOS é acionado. Sempre presente (nunca `null`) — sem SMTP configurado,
   *  `send()` rejeita com `EmailNotConfiguredError` e o aviso só falha (logado), nunca o alerta em si. */
  readonly mail: MailPort;
  readonly log: FastifyBaseLogger;
}

// ==================================================================== avaliação (§9, PassengerRidePort.rate)

export interface RateTripInput {
  /** `unknown` de propósito (mesmo padrão de `pickupCode` em `DriverTripPort.start`): o FORMATO é checado
   *  aqui dentro, fora do cache de idempotência — um corpo mal formado nem chega a abrir transação. */
  readonly stars: unknown;
  readonly favorite?: boolean | undefined;
  /** Texto livre, só para a central (o motorista não lê). Vazio = sem comentário. Nunca vai para o log. */
  readonly comment?: string | undefined;
}

/** Mesmo teto de `trip_ratings_comment_len` (0029). */
const RATING_COMMENT_MAX_LENGTH = 500;

function isValidStars(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;
}

export type RateOutcome =
  | { readonly kind: 'ok' }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_completed' }
  | { readonly kind: 'already_rated' }
  | { readonly kind: 'rating_window_closed' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

/**
 * Ordem das checagens (contrato, R3 — mesmo padrão de `DriverTripPort.start`): (1) formato de `stars` —
 * fora de tudo, nem abre transação; (2) dentro da transação (idempotência + `SAVEPOINT`): existência/dono,
 * depois o `INSERT` deixa o gatilho decidir `not_completed`/`already_rated`/`rating_window_closed`.
 * `favorite: true` chama o MESMO `upsertFavoriteDriver` de `FavoriteDriverPort.set`, na mesma transação —
 * se o gatilho de favorito recusar por algum motivo imprevisto (não deveria: a corrida acabou de ser
 * confirmada `completed` com este motorista), a AVALIAÇÃO não é desfeita por isso; só o favorito falha,
 * registrado em log.
 */
export async function rateTrip(deps: RelationServiceDeps, passengerId: string, tripId: string, input: RateTripInput, idempotencyKey: string): Promise<RateOutcome> {
  if (!isValidStars(input.stars)) {
    return { kind: 'validation', fields: { stars: 'Informe uma nota inteira de 1 a 5.' } };
  }
  const stars = input.stars;
  const comment = cleanMessageText(input.comment ?? '') || null;
  if (comment && comment.length > RATING_COMMENT_MAX_LENGTH) {
    return { kind: 'validation', fields: { comment: `Use até ${RATING_COMMENT_MAX_LENGTH} letras no comentário.` } };
  }

  const client = await deps.pool.connect();
  try {
    await client.query('BEGIN');
    const outcome = await withIdempotency<{ kind: string }>(
      client,
      { accountId: passengerId, route: 'POST /v1/trips/:id/rating', idempotencyKey, requestBody: { tripId, stars, favorite: input.favorite ?? false, ...(comment ? { comment } : {}) } },
      async () => {
        const trip = await getTripById(client, tripId);
        if (!trip || trip.passengerId !== passengerId) return { status: 404, body: { kind: 'not_found' } };
        // Defesa em profundidade antes de bater no gatilho: evita um `INSERT` certo de virar `unavailable`
        // por falta de `driverId` numa corrida que, por bug alhures, chegasse a `completed` sem motorista.
        if (trip.status !== 'completed' || !trip.driverId) return { status: 409, body: { kind: 'not_completed' } };

        await client.query('SAVEPOINT insert_rating');
        try {
          await insertTripRating(client, { tripId, raterId: passengerId, rateeId: trip.driverId, stars, comment });
          await client.query('RELEASE SAVEPOINT insert_rating');
        } catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT insert_rating');
          const pg = err as PgError;
          if (pg.code === '23505' && pg.constraint === 'trip_ratings_trip_key') return { status: 409, body: { kind: 'already_rated' } };
          if (pg.code === '23514' && pg.constraint === 'trip_ratings_requires_completed_trip') return { status: 409, body: { kind: 'not_completed' } };
          if (pg.code === '23514' && pg.constraint === 'trip_ratings_window_closed') return { status: 409, body: { kind: 'rating_window_closed' } };
          throw err;
        }

        if (input.favorite) {
          await client.query('SAVEPOINT set_favorite_on_rate');
          try {
            await upsertFavoriteDriverRow(client, passengerId, trip.driverId);
            await client.query('RELEASE SAVEPOINT set_favorite_on_rate');
          } catch (err) {
            await client.query('ROLLBACK TO SAVEPOINT set_favorite_on_rate');
            deps.log.error({ event: 'rate_trip_favorite_side_effect_failed', tripId, message: err instanceof Error ? err.message : String(err) });
          }
        }
        return { status: 200, body: { kind: 'ok' } };
      },
    );
    await client.query('COMMIT');
    return outcome.body as RateOutcome;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof IdempotencyKeyReusedError) return { kind: 'idempotency_key_reused' };
    deps.log.error({ event: 'rate_trip_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

// ==================================================================== favorito (§9, FavoriteDriverPort)

export interface FavoriteDriverDto {
  readonly driverId: string;
  readonly firstName: string;
}

export async function getFavoriteDriver(pool: Pool, passengerId: string): Promise<FavoriteDriverDto | null> {
  const row = await findFavoriteDriver(pool, passengerId);
  return row ? { driverId: row.driverId, firstName: firstNameOf(row.fullName) } : null;
}

export type SetFavoriteOutcome =
  | { readonly kind: 'ok'; readonly favorite: FavoriteDriverDto }
  | { readonly kind: 'no_completed_trip_with_driver' }
  | { readonly kind: 'unavailable' };

/** `set()` sobrescreve — nunca lista (PK só em `passenger_id`). Gatilho `passenger_favorite_drivers_guard` (0029) é quem decide. */
export async function setFavoriteDriver(pool: Pool, passengerId: string, driverId: string): Promise<SetFavoriteOutcome> {
  try {
    await upsertFavoriteDriverRow(pool, passengerId, driverId);
  } catch (err) {
    const pg = err as PgError;
    if (pg.code === '23514' || pg.code === '23503') return { kind: 'no_completed_trip_with_driver' };
    throw err;
  }
  const row = await findFavoriteDriver(pool, passengerId);
  if (!row) throw new Error(`passenger_favorite_drivers: upsert para ${passengerId} não apareceu na releitura (inesperado)`);
  return { kind: 'ok', favorite: { driverId: row.driverId, firstName: firstNameOf(row.fullName) } };
}

/** Idempotente: já sem favorito também é sucesso (contrato `FavoriteDriverPort.clear`). */
export async function clearFavoriteDriver(pool: Pool, passengerId: string): Promise<void> {
  await clearFavoriteDriverRow(pool, passengerId);
}

// ==================================================================== SOS (§8, SafetyPort)

export interface RaiseSafetyAlertInput {
  readonly point?: { readonly latitude: number; readonly longitude: number } | undefined;
}

export type RaiseSafetyAlertOutcome =
  | { readonly kind: 'ok'; readonly alertId: string }
  | { readonly kind: 'not_found' }
  /** Só `driver_mismatch`: sem motorista atribuído ou corrida encerrada. */
  | { readonly kind: 'invalid_transition' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

/** Quem recebe o aviso do SOS (D-15) — o mesmo papel que já lê `GET /v1/admin/safety-alerts` (admin-route.ts). */
const SAFETY_ALERT_RECIPIENT_ROLES = ['dono', 'operacao'] as const;

/** Texto do aviso (D-15). Puro — sem I/O, testável sem banco nem SMTP. Nunca inclui o `to` (quem chama preenche). */
export function safetyAlertNoticeMessage(input: {
  readonly tripId: string;
  readonly raisedByRole: 'passenger' | 'driver';
  readonly point: { readonly lat: number; readonly lng: number } | null;
  readonly kind?: SafetyAlertKind;
}): { readonly subject: string; readonly text: string; readonly html: string } {
  if (input.kind === 'driver_mismatch') {
    const what = 'Um passageiro avisou que quem chegou não é o motorista da foto.';
    const next = 'Abra o painel administrativo (Operação > Alertas de segurança) e fale com o passageiro. Quando o motorista enviar a selfie pedida, ela aparece em Conferir selfies.';
    return {
      subject: `VuumBora: passageiro não reconheceu o motorista (${input.tripId.slice(0, 8)})`,
      text: [what, '', `Corrida: ${input.tripId}`, '', next].join('\n'),
      html: renderMailHtml({
        preheader: `Passageiro não reconheceu o motorista (${input.tripId.slice(0, 8)})`,
        heading: 'Não é o motorista da foto',
        greeting: 'Olá!',
        paragraphs: [what, `Corrida: ${input.tripId}`],
        warnings: [next],
        warningsLabel: 'Ação necessária',
      }),
    };
  }
  const who = input.raisedByRole === 'passenger' ? 'o passageiro' : 'o motorista';
  const where = input.point ? `Localização informada: ${input.point.lat.toFixed(5)}, ${input.point.lng.toFixed(5)}.` : 'Sem localização no momento do alerta.';
  return {
    subject: `VuumBora: SOS acionado numa corrida (${input.tripId.slice(0, 8)})`,
    text: [
      'Um botão de SOS foi acionado agora numa corrida.',
      '',
      `Corrida: ${input.tripId}`,
      `Acionado por: ${who}.`,
      where,
      '',
      'Abra o painel administrativo (Operação > SOS) para ver os detalhes e agir.',
    ].join('\n'),
    html: renderMailHtml({
      preheader: `SOS acionado numa corrida (${input.tripId.slice(0, 8)})`,
      heading: 'SOS acionado',
      greeting: 'Olá!',
      paragraphs: ['Um botão de SOS foi acionado agora numa corrida.', `Corrida: ${input.tripId}`, `Acionado por: ${who}.`, where],
      warnings: ['Abra o painel administrativo (Operação > SOS) para ver os detalhes e agir.'],
      warningsLabel: 'Ação necessária',
    }),
  };
}

/**
 * Aviso em segundo plano (D-15): o tempo da resposta do SOS não muda, e falha de e-mail (SMTP ausente ou
 * fora do ar) NUNCA desfaz o alerta já gravado — ele continua visível em `GET /v1/admin/safety-alerts`
 * mesmo sem nenhum e-mail entregue. Cada destinatário é tentado de forma independente: um endereço que
 * rejeita não impede os outros. Log só com contagens/códigos — nunca endereço de e-mail nem localização.
 */
async function notifySafetyAlertByEmail(
  deps: RelationServiceDeps,
  input: { readonly tripId: string; readonly raisedByRole: 'passenger' | 'driver'; readonly point: { readonly lat: number; readonly lng: number } | null; readonly kind: SafetyAlertKind },
): Promise<void> {
  const recipients = await listActiveAdminEmailsByRole(deps.pool, SAFETY_ALERT_RECIPIENT_ROLES);
  if (recipients.length === 0) {
    deps.log.warn({ event: 'safety_alert_email_no_recipients' });
    return;
  }
  const message = safetyAlertNoticeMessage(input);
  for (const to of recipients) {
    try {
      await deps.mail.send({ ...message, to });
    } catch (err) {
      deps.log.warn({ event: 'safety_alert_email_failed', ...describeErrorForLog(err) });
    }
  }
}

/**
 * Comum aos dois apps (`POST /v1/trips/:id/sos` e `POST /v1/driver/trips/:id/sos`) — `role`/`actorId` já
 * vêm resolvidos e CONFERIDOS pela rota (A3: dono da corrida ou motorista ATRIBUÍDO; nunca `403`, sempre
 * `404` para não confirmar a existência da corrida a quem não participa dela). O gatilho
 * `trip_safety_alerts_guard` (0029) é a SEGUNDA camada da mesma regra — defesa em profundidade, não a
 * única linha de defesa.
 *
 * "Chega ao painel" (§8) porque a linha nasce em `trip_safety_alerts`, a fonte que a fatia C15 já lista
 * (`GET /v1/admin/safety-alerts`). O e-mail de aviso (D-15) só dispara numa inserção FRESCA — `freshAlertId`
 * só é preenchido DENTRO do `run()` de `withIdempotency`, que não roda de novo num replay (mesma
 * `Idempotency-Key`); sem essa distinção, repetir a chamada (rede caindo, retry do app) reenviaria o
 * aviso a cada tentativa.
 */
export async function raiseSafetyAlert(
  deps: RelationServiceDeps,
  role: 'passenger' | 'driver',
  actorId: string,
  tripId: string,
  input: RaiseSafetyAlertInput,
  idempotencyKey: string,
  kind: SafetyAlertKind = 'sos',
): Promise<RaiseSafetyAlertOutcome> {
  const client = await deps.pool.connect();
  let freshAlertId: string | null = null;
  try {
    await client.query('BEGIN');
    const outcome = await withIdempotency<{ kind: string; alertId?: string }>(
      client,
      { accountId: actorId, route: `POST /v1/${role === 'driver' ? 'driver/trips' : 'trips'}/:id/${kind === 'sos' ? 'sos' : 'driver-mismatch'}`, idempotencyKey, requestBody: { tripId, point: input.point ?? null } },
      async () => {
        const trip = await getTripById(client, tripId);
        if (!trip) return { status: 404, body: { kind: 'not_found' } };
        const isOwner = role === 'passenger' ? trip.passengerId === actorId : trip.driverId === actorId;
        if (!isOwner) return { status: 404, body: { kind: 'not_found' } };

        if (kind === 'driver_mismatch') {
          // Um aviso por corrida: tocar de novo devolve o mesmo, sem encher o painel nem pedir outra selfie.
          const existing = await findDriverMismatchAlert(client, tripId);
          if (existing) return { status: 200, body: { kind: 'ok', alertId: existing } };
          if (!trip.driverId || TERMINAL_STATUSES.has(trip.status)) return { status: 409, body: { kind: 'invalid_transition' } };
          await requireSelfieAfterReport(client, trip.driverId, tripId, actorId);
        }
        const point = input.point ? { lat: input.point.latitude, lng: input.point.longitude } : null;
        const alertId = await insertSafetyAlert(client, { tripId, role, actorId, point, kind });
        freshAlertId = alertId;
        return { status: 200, body: { kind: 'ok', alertId } };
      },
    );
    await client.query('COMMIT');
    if (outcome.body.kind === 'ok') {
      const alertId = outcome.body.alertId!;
      if (freshAlertId === alertId) {
        const point = input.point ? { lat: input.point.latitude, lng: input.point.longitude } : null;
        runInBackground(
          () => notifySafetyAlertByEmail(deps, { tripId, raisedByRole: role, point, kind }),
          (err) => deps.log.warn({ event: 'safety_alert_email_failed_internal', ...describeErrorForLog(err) }),
        );
      }
      return { kind: 'ok', alertId };
    }
    return outcome.body as RaiseSafetyAlertOutcome;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof IdempotencyKeyReusedError) return { kind: 'idempotency_key_reused' };
    deps.log.error({ event: 'raise_safety_alert_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

// ==================================================================== link de viagem compartilhada (§9, C12)

export interface TripShareLinkDto {
  readonly token: string;
  readonly expiresAt: string;
}

export type ShareTripOutcome =
  | { readonly kind: 'ok'; readonly link: TripShareLinkDto }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'idempotency_key_reused' }
  | { readonly kind: 'unavailable' };

const SHARE_TOKEN_BYTES = 24; // base64url: 32 caracteres — dentro do CHECK `trip_share_links_token_format` (16 a 64).

/**
 * Idempotente por DUAS vias: a MESMA `idempotencyKey` devolve a resposta cacheada (padrão comum de toda
 * rota `POST` de corrida); uma `idempotencyKey` DIFERENTE ainda devolve o MESMO link, porque
 * `UNIQUE(trip_id)` em `trip_share_links` não deixa nascer um segundo token para a mesma corrida — a
 * garantia "nunca gera token novo para a mesma corrida" (0029) é de NEGÓCIO, não só de cache de replay.
 */
export async function shareTrip(deps: RelationServiceDeps, passengerId: string, tripId: string, idempotencyKey: string): Promise<ShareTripOutcome> {
  const client = await deps.pool.connect();
  try {
    await client.query('BEGIN');
    const outcome = await withIdempotency<{ kind: string; token?: string; expiresAt?: string }>(
      client,
      { accountId: passengerId, route: 'POST /v1/trips/:id/share', idempotencyKey, requestBody: { tripId } },
      async () => {
        const trip = await getTripById(client, tripId);
        if (!trip || trip.passengerId !== passengerId) return { status: 404, body: { kind: 'not_found' } };
        const token = randomBytes(SHARE_TOKEN_BYTES).toString('base64url');
        const row = await insertOrGetShareLink(client, tripId, passengerId, token);
        return { status: 200, body: { kind: 'ok', token: row.token, expiresAt: row.expiresAt.toISOString() } };
      },
    );
    await client.query('COMMIT');
    if (outcome.body.kind === 'ok') return { kind: 'ok', link: { token: outcome.body.token!, expiresAt: outcome.body.expiresAt! } };
    return outcome.body as ShareTripOutcome;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof IdempotencyKeyReusedError) return { kind: 'idempotency_key_reused' };
    deps.log.error({ event: 'share_trip_failed_internal', message: err instanceof Error ? err.message : String(err) });
    return { kind: 'unavailable' };
  } finally {
    client.release();
  }
}

export interface SharedTripSnapshotDto {
  readonly status: TripStatus;
  readonly driver?: { readonly firstName: string; readonly plate: string };
  readonly point?: { readonly latitude: number; readonly longitude: number };
}

/**
 * Leitura PÚBLICA (`GET /v1/share/:token`, sem login, C12). `404 not_found` para token inexistente, link
 * já expirado (TTL de 24h) OU corrida já TERMINAL — as três iguais, de propósito (mesmo padrão de
 * visibilidade A3 do resto do pacote: não vaza qual dos três é). A corrida chegar a um estado terminal é
 * o gate REAL (a migração 0029 documenta `expires_at` como só um TETO de segurança, não a validade
 * verdadeira) — por isso a checagem de `TERMINAL_STATUSES` aqui, além do `expires_at > now()` já aplicado
 * em `findTripIdByShareToken`.
 */
export async function viewSharedTrip(pool: Pool, token: string): Promise<{ readonly kind: 'ok'; readonly snapshot: SharedTripSnapshotDto } | { readonly kind: 'not_found' }> {
  const tripId = await findTripIdByShareToken(pool, token);
  if (!tripId) return { kind: 'not_found' };
  const trip = await getTripById(pool, tripId);
  if (!trip || TERMINAL_STATUSES.has(trip.status)) return { kind: 'not_found' };

  let driver: SharedTripSnapshotDto['driver'];
  let point: SharedTripSnapshotDto['point'];
  if (trip.driverId && trip.vehicleId) {
    const summary = await findDriverSummaryForTripVehicle(pool, trip.driverId, trip.vehicleId);
    if (summary) driver = { firstName: firstNameOf(summary.full_name), plate: summary.plate };
    const presence = await findDriverPresence(pool, trip.driverId);
    if (presence) point = { latitude: presence.lat, longitude: presence.lng };
  }
  return { kind: 'ok', snapshot: { status: trip.status, ...(driver ? { driver } : {}), ...(point ? { point } : {}) } };
}
