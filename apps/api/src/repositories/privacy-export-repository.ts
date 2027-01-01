/**
 * Camada de dados da fase L2 da fila LGPD (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B5/§B6/§B7,
 * LG4/LG5): o token de uso único (`privacy_export_tokens`, migração 0050) e as consultas que montam o
 * pacote de dados na hora (nada aqui é guardado — o JSON nasce e morre na resposta de
 * `GET /v1/privacy/exports/:token`).
 *
 * LG5: todo SELECT desta fatia é um ALLOW-LIST explícito de colunas — nunca `SELECT *`. Ficam de fora,
 * sempre: `password_hash`, qualquer `*_hash` de IP, `review_note`/`suspension_reason`/notas internas de
 * admin, `storage_key`/`sha256` de documento (o arquivo nunca é o pacote) e qualquer tabela de
 * antifraude (`risk_*`) — exatamente a lista do §B5.
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

// ---------------------------------------------------------------------------------------------------------------------
// Token de uso único (§B5/§B6)
// ---------------------------------------------------------------------------------------------------------------------

export interface ExportTokenRow {
  readonly id: string;
  readonly expiresAt: string;
}

export async function insertExportToken(
  client: PoolClient,
  input: { readonly requestId: string; readonly tokenHash: string; readonly expiresAtMs: number },
): Promise<ExportTokenRow> {
  const result = await client.query<{ id: string; expires_at: Date }>(
    `INSERT INTO privacy_export_tokens (request_id, token_hash, expires_at) VALUES ($1, $2, to_timestamp($3::double precision / 1000))
     RETURNING id, expires_at`,
    [input.requestId, input.tokenHash, input.expiresAtMs],
  );
  const row = result.rows[0]!;
  return { id: row.id, expiresAt: row.expires_at.toISOString() };
}

/**
 * LG4 (token usado, vencido ou inventado respondem igual) + LG3-like concorrência (duas abas clicando o
 * MESMO link ao mesmo tempo): `UPDATE ... WHERE used_at IS NULL AND expires_at > now() RETURNING` é
 * ATÔMICO — só UMA chamada concorrente vence a corrida e recebe `request_id`; a outra recebe `null` como
 * se o token já não existisse. Nenhum `SELECT` antes: o `UPDATE` É a verificação (ler antes e decidir
 * depois abriria a janela de corrida que o `LIMIT` dentro de `UNION` já ensinou a temer, §4 do próprio
 * documento de teste — aqui não é UNION, mas o princípio "quem decide tem que ser quem trava" é o mesmo).
 */
export async function claimExportToken(db: Queryable, tokenHash: string): Promise<{ readonly requestId: string } | null> {
  const result = await db.query<{ request_id: string }>(
    `UPDATE privacy_export_tokens SET used_at = now()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
    RETURNING request_id`,
    [tokenHash],
  );
  const row = result.rows[0];
  return row ? { requestId: row.request_id } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Pacote — conta (passageiro ou motorista), §B5 "o que entra no pacote"
// ---------------------------------------------------------------------------------------------------------------------

export interface ExportAccountProfile {
  readonly accountType: 'passenger' | 'driver';
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly birthDate: string | null;
  readonly status: string;
  readonly createdAt: string;
}

export async function findAccountForExport(db: Queryable, accountId: string): Promise<ExportAccountProfile | null> {
  const result = await db.query<{
    account_type: 'passenger' | 'driver'; email: string; full_name: string; phone: string | null;
    birth_date: string | null; status: string; created_at: Date;
  }>(
    `SELECT account_type, email, full_name, phone, to_char(birth_date, 'YYYY-MM-DD') AS birth_date, status, created_at
       FROM accounts WHERE id = $1`,
    [accountId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    accountType: row.account_type, email: row.email, fullName: row.full_name, phone: row.phone,
    birthDate: row.birth_date, status: row.status, createdAt: row.created_at.toISOString(),
  };
}

export interface ExportConsent {
  readonly document: string;
  readonly version: string;
  readonly acceptedAt: string;
}

/** Sem `ip_hash` (LG5). */
export async function findConsentsForExport(db: Queryable, accountId: string): Promise<readonly ExportConsent[]> {
  const result = await db.query<{ document: string; version: string; accepted_at: Date }>(
    `SELECT document, version, accepted_at FROM account_consents WHERE account_id = $1 ORDER BY accepted_at ASC`,
    [accountId],
  );
  return result.rows.map((row) => ({ document: row.document, version: row.version, acceptedAt: row.accepted_at.toISOString() }));
}

export interface ExportDevice {
  readonly platform: string;
  readonly deviceLabel: string | null;
  readonly appVersion: string | null;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly revokedAt: string | null;
}

/** Sem `installation_id` (§B5: "aparelhos (sem installation_id)"). */
export async function findDevicesForExport(db: Queryable, accountId: string): Promise<readonly ExportDevice[]> {
  const result = await db.query<{
    platform: string; device_label: string | null; app_version: string | null;
    first_seen_at: Date; last_seen_at: Date; revoked_at: Date | null;
  }>(
    `SELECT platform, device_label, app_version, first_seen_at, last_seen_at, revoked_at
       FROM devices WHERE account_id = $1 ORDER BY first_seen_at ASC`,
    [accountId],
  );
  return result.rows.map((row) => ({
    platform: row.platform, deviceLabel: row.device_label, appVersion: row.app_version,
    firstSeenAt: row.first_seen_at.toISOString(), lastSeenAt: row.last_seen_at.toISOString(),
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
  }));
}

export interface ExportTrip {
  readonly id: string;
  readonly role: 'passenger' | 'driver';
  readonly status: string;
  readonly categorySlug: string;
  readonly originLabel: string;
  readonly originAddress: string;
  readonly destinationLabel: string;
  readonly destinationAddress: string;
  readonly finalPriceCents: number | null;
  readonly requestedAt: string;
  readonly completedAt: string | null;
  readonly cancelledAt: string | null;
}

/**
 * Histórico com valores e os endereços AINDA NÃO anonimizados (§B5): lê a coluna como está — se a corrida
 * já passou pela anonimização por retenção (M5-5), o endereço já virou `null`/texto genérico ali mesmo, e
 * este SELECT devolve exatamente isso, sem reconstruir nada. `role` conta de qual lado a conta participou
 * (uma conta é SEMPRE um dos dois, nunca os dois na mesma corrida).
 */
export async function findTripsForExport(db: Queryable, accountId: string): Promise<readonly ExportTrip[]> {
  const result = await db.query<{
    id: string; role: 'passenger' | 'driver'; status: string; category_slug: string;
    origin_label: string; origin_address: string; destination_label: string; destination_address: string;
    final_price_cents: number | null; requested_at: Date; completed_at: Date | null; cancelled_at: Date | null;
  }>(
    `SELECT id, (CASE WHEN passenger_id = $1 THEN 'passenger' ELSE 'driver' END) AS role,
            status, category_slug, origin_label, origin_address, destination_label, destination_address,
            final_price_cents, requested_at, completed_at, cancelled_at
       FROM trips WHERE passenger_id = $1 OR driver_id = $1
       ORDER BY requested_at ASC`,
    [accountId],
  );
  return result.rows.map((row) => ({
    id: row.id, role: row.role, status: row.status, categorySlug: row.category_slug,
    originLabel: row.origin_label, originAddress: row.origin_address,
    destinationLabel: row.destination_label, destinationAddress: row.destination_address,
    finalPriceCents: row.final_price_cents, requestedAt: row.requested_at.toISOString(),
    completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    cancelledAt: row.cancelled_at ? row.cancelled_at.toISOString() : null,
  }));
}

export interface ExportRatingGiven {
  readonly tripId: string;
  readonly stars: number;
  readonly comment: string | null;
  readonly createdAt: string;
}

/** Só as avaliações DADAS pelo titular (`rater_id`), nunca as recebidas (§B5). */
export async function findRatingsGivenForExport(db: Queryable, accountId: string): Promise<readonly ExportRatingGiven[]> {
  const result = await db.query<{ trip_id: string; stars: number; comment: string | null; created_at: Date }>(
    `SELECT trip_id, stars, comment, created_at FROM trip_ratings WHERE rater_id = $1 ORDER BY created_at ASC`,
    [accountId],
  );
  return result.rows.map((row) => ({ tripId: row.trip_id, stars: row.stars, comment: row.comment, createdAt: row.created_at.toISOString() }));
}

export interface ExportSavedPlace {
  readonly kind: string;
  readonly name: string;
  readonly address: string;
  readonly neighborhood: string | null;
  readonly lat: number;
  readonly lng: number;
  readonly createdAt: string;
}

/** Casa, trabalho e favoritos (0068): endereço que a própria pessoa guardou. */
export async function findSavedPlacesForExport(db: Queryable, passengerId: string): Promise<readonly ExportSavedPlace[]> {
  const result = await db.query<Omit<ExportSavedPlace, 'createdAt'> & { created_at: Date }>(
    `SELECT kind, name, address, neighborhood, lat, lng, created_at FROM passenger_saved_places WHERE passenger_id = $1 ORDER BY created_at, id`,
    [passengerId],
  );
  return result.rows.map(({ created_at, ...row }) => ({ ...row, createdAt: created_at.toISOString() }));
}

export async function findFavoriteDriverForExport(db: Queryable, passengerId: string): Promise<{ readonly driverId: string; readonly createdAt: string } | null> {
  const result = await db.query<{ driver_id: string; created_at: Date }>(
    `SELECT driver_id, created_at FROM passenger_favorite_drivers WHERE passenger_id = $1`,
    [passengerId],
  );
  const row = result.rows[0];
  return row ? { driverId: row.driver_id, createdAt: row.created_at.toISOString() } : null;
}

export interface ExportDriverProfile {
  readonly status: string;
  readonly linkedAt: string;
  readonly approvedAt: string | null;
  readonly suspendedAt: string | null;
  readonly cpf: string | null;
  readonly cnhNumber: string | null;
  readonly cnhCategory: string | null;
  readonly cnhExpiresOn: string | null;
}

/** Sem `suspended_by` (id de admin) nem `suspension_reason` (nota interna, LG5). CPF/CNH são dados do
 * PRÓPRIO titular (o que a lei pede para devolver), não segredo do sistema — ficam dentro. */
export async function findDriverProfileForExport(db: Queryable, accountId: string): Promise<ExportDriverProfile | null> {
  const result = await db.query<{
    status: string; linked_at: Date; approved_at: Date | null; suspended_at: Date | null;
    cpf: string | null; cnh_number: string | null; cnh_category: string | null; cnh_expires_on: string | null;
  }>(
    `SELECT status, linked_at, approved_at, suspended_at, cpf, cnh_number, cnh_category, to_char(cnh_expires_on, 'YYYY-MM-DD') AS cnh_expires_on
       FROM drivers WHERE account_id = $1`,
    [accountId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    status: row.status, linkedAt: row.linked_at.toISOString(),
    approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
    suspendedAt: row.suspended_at ? row.suspended_at.toISOString() : null,
    cpf: row.cpf, cnhNumber: row.cnh_number, cnhCategory: row.cnh_category, cnhExpiresOn: row.cnh_expires_on,
  };
}

export interface ExportVehicle {
  readonly plate: string;
  readonly brand: string;
  readonly model: string;
  readonly manufactureYear: number;
  readonly color: string;
  readonly status: string;
  readonly createdAt: string;
}

export async function findVehiclesForExport(db: Queryable, driverId: string): Promise<readonly ExportVehicle[]> {
  const result = await db.query<{ plate: string; brand: string; model: string; manufacture_year: number; color: string; status: string; created_at: Date }>(
    `SELECT plate, brand, model, manufacture_year, color, status, created_at FROM vehicles WHERE driver_id = $1 ORDER BY created_at ASC`,
    [driverId],
  );
  return result.rows.map((row) => ({
    plate: row.plate, brand: row.brand, model: row.model, manufactureYear: row.manufacture_year,
    color: row.color, status: row.status, createdAt: row.created_at.toISOString(),
  }));
}

export interface ExportDriverDocument {
  readonly typeCode: string;
  readonly status: string;
  readonly createdAt: string;
  readonly submittedAt: string | null;
  readonly reviewedAt: string | null;
  readonly expiresOn: string | null;
  readonly rejectionCode: string | null;
}

/** Só METADADOS (§B5: "tipo, situação, datas — incluir o arquivo é decisão do advogado"): sem
 * `storage_key`, `sha256`, `reviewed_by` (id de admin) nem `review_note` (nota interna, LG5). */
export async function findDriverDocumentsForExport(db: Queryable, driverId: string): Promise<readonly ExportDriverDocument[]> {
  const result = await db.query<{
    type_code: string; status: string; created_at: Date; submitted_at: Date | null;
    reviewed_at: Date | null; expires_on: string | null; rejection_code: string | null;
  }>(
    `SELECT type_code, status, created_at, submitted_at, reviewed_at, to_char(expires_on, 'YYYY-MM-DD') AS expires_on, rejection_code
       FROM driver_documents WHERE driver_id = $1 ORDER BY created_at ASC`,
    [driverId],
  );
  return result.rows.map((row) => ({
    typeCode: row.type_code, status: row.status, createdAt: row.created_at.toISOString(),
    submittedAt: row.submitted_at ? row.submitted_at.toISOString() : null,
    reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null,
    expiresOn: row.expires_on, rejectionCode: row.rejection_code,
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Pacote — candidatura e lista de espera (sujeitos sem conta, §B5)
// ---------------------------------------------------------------------------------------------------------------------

export interface ExportDriverApplication {
  readonly name: string;
  readonly email: string;
  readonly phone: string;
  readonly city: string;
  readonly state: string;
  readonly status: string;
  readonly createdAt: string;
}

export async function findDriverApplicationForExport(db: Queryable, id: string): Promise<ExportDriverApplication | null> {
  const result = await db.query<{ name: string; email: string; phone: string; city: string; state: string; status: string; created_at: Date }>(
    `SELECT name, email, phone, city, state, status, created_at FROM driver_applications WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { name: row.name, email: row.email, phone: row.phone, city: row.city, state: row.state, status: row.status, createdAt: row.created_at.toISOString() };
}

export interface ExportWaitlistSignup {
  readonly email: string;
  readonly profile: string | null;
  readonly createdAt: string;
}

export async function findWaitlistSignupForExport(db: Queryable, id: string): Promise<ExportWaitlistSignup | null> {
  const result = await db.query<{ email: string; profile: string | null; created_at: Date }>(
    `SELECT email, profile, created_at FROM waitlist_signups WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? { email: row.email, profile: row.profile, createdAt: row.created_at.toISOString() } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Replay por Idempotency-Key (mesmo padrão de `risk-case-repository.ts#lastResolveAudit`)
// ---------------------------------------------------------------------------------------------------------------------

export interface LastExportAudit {
  readonly idempotencyKey: string | null;
  readonly expiresAt: string | null;
  readonly emailSent: boolean;
}

/** Última execução de `fulfil/export` para este pedido — usada SÓ para decidir replay (mesma chave) vs.
 * nova chamada (chave diferente, novo token, novo e-mail). Nunca leva o token em si (LG4/LG5). */
export async function lastExportAudit(db: Queryable, requestId: string): Promise<LastExportAudit | null> {
  const result = await db.query<{ key: string | null; expires_at: string | null; email_sent: boolean | null }>(
    `SELECT after ->> 'idempotencyKey' AS key, after ->> 'expiresAt' AS expires_at, (after ->> 'emailSent')::boolean AS email_sent
       FROM admin_audit_log WHERE action = 'privacy_request.export_sent' AND target_id = $1
       ORDER BY created_at DESC LIMIT 1`,
    [requestId],
  );
  const row = result.rows[0];
  return row ? { idempotencyKey: row.key, expiresAt: row.expires_at, emailSent: row.email_sent ?? false } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Contato para o e-mail de entrega do link (§B5) — nunca o pacote em si, só para onde mandar.
// ---------------------------------------------------------------------------------------------------------------------

export interface ExportDeliveryContact {
  readonly email: string;
  readonly fullName: string;
}

export async function findDriverApplicationContact(db: Queryable, id: string): Promise<ExportDeliveryContact | null> {
  const result = await db.query<{ email: string; name: string }>(`SELECT email, name FROM driver_applications WHERE id = $1`, [id]);
  const row = result.rows[0];
  return row ? { email: row.email, fullName: row.name } : null;
}

export async function findWaitlistContact(db: Queryable, id: string): Promise<ExportDeliveryContact | null> {
  const result = await db.query<{ email: string }>(`SELECT email FROM waitlist_signups WHERE id = $1`, [id]);
  const row = result.rows[0];
  // waitlist_signups não tem nome: a saudação do e-mail (greetingFor) trata string vazia como "Olá!" — nunca undefined.
  return row ? { email: row.email, fullName: '' } : null;
}
