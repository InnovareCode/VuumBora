/**
 * Camada de dados — concessão/revogação de categoria MODIFIER a um motorista específico (PG-03/CD-02,
 * `docs/itens-abertos.md` bloco 3; tabela e gatilho da migração 0028, estendidos pela 0047).
 *
 * Idempotência pela MESMA técnica de `admin-driver-application-repository.ts::updateDriverApplicationStatus`:
 * uma única query com `WHERE` que só afeta linha quando a transição é válida; o serviço interpreta "afetou
 * 0 linhas" lendo `findDriverCategoryEligibilityState` (replay com a MESMA `Idempotency-Key` = sucesso
 * repetido; qualquer outro caso = 409).
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export type DriverCategoryEligibilityStatus = 'pending' | 'approved' | 'rejected' | 'active' | 'revoked';

export interface DriverCategoryEligibilityItem {
  readonly categorySlug: string;
  readonly categoryName: string;
  /** `null` = o motorista nunca teve candidatura/concessão nesta categoria. */
  readonly status: DriverCategoryEligibilityStatus | null;
  readonly requestedAt: string | null;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
}

interface ListRow {
  category_slug: string;
  name: string;
  status: DriverCategoryEligibilityStatus | null;
  requested_at: Date | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
}

/** Toda categoria MODIFIER (motorista_mulher, pet, entrega) com o status deste motorista — `null` quando nunca houve linha. */
export async function listDriverCategoryEligibility(db: Queryable, driverId: string): Promise<readonly DriverCategoryEligibilityItem[]> {
  const result = await db.query<ListRow>(
    `SELECT rc.slug AS category_slug, rc.name, e.status, e.requested_at, e.reviewed_by, e.reviewed_at
       FROM ride_categories rc
       LEFT JOIN driver_category_eligibility e ON e.driver_id = $1 AND e.category_slug = rc.slug
      WHERE rc.kind = 'modifier'
      ORDER BY rc.sort_order, rc.slug`,
    [driverId],
  );
  return result.rows.map((row) => ({
    categorySlug: row.category_slug,
    categoryName: row.name,
    status: row.status,
    requestedAt: row.requested_at ? new Date(row.requested_at).toISOString() : null,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
  }));
}

interface DecisionRow {
  status: DriverCategoryEligibilityStatus;
  reviewed_at: Date;
}

/**
 * Concede (`status = 'active'`). Funciona tanto para a PRIMEIRA concessão (sem linha ainda) quanto para
 * RECONSIDERAR uma linha `pending`/`rejected`/`revoked` — nunca para uma linha já `active` (a condição do
 * `WHERE` do `DO UPDATE` só dispara fora de `active`; já active não afeta linha nenhuma, e o serviço lê o
 * estado para decidir se é replay ou 409). O gatilho `driver_category_eligibility_guard` (0047) é quem
 * recusa categoria não-modifier ou motorista não `approved` — esta função não duplica a regra.
 */
export async function grantDriverCategory(
  db: Queryable,
  input: { readonly driverId: string; readonly categorySlug: string; readonly adminId: string; readonly idempotencyKey: string },
): Promise<DecisionRow | null> {
  const result = await db.query<DecisionRow>(
    `INSERT INTO driver_category_eligibility (driver_id, category_slug, status, requested_at, reviewed_by, reviewed_at, decision_idempotency_key)
     VALUES ($1, $2, 'active', now(), $3, now(), $4)
     ON CONFLICT (driver_id, category_slug) DO UPDATE
        SET status = 'active', reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at, decision_idempotency_key = EXCLUDED.decision_idempotency_key
      WHERE driver_category_eligibility.status <> 'active'
     RETURNING status, reviewed_at`,
    [input.driverId, input.categorySlug, input.adminId, input.idempotencyKey],
  );
  return result.rows[0] ?? null;
}

/** Revoga (`status = 'revoked'`) — só a partir de `active`; qualquer outro estado (ou linha inexistente) não afeta nada. */
export async function revokeDriverCategory(
  db: Queryable,
  input: { readonly driverId: string; readonly categorySlug: string; readonly adminId: string; readonly idempotencyKey: string },
): Promise<DecisionRow | null> {
  const result = await db.query<DecisionRow>(
    `UPDATE driver_category_eligibility
        SET status = 'revoked', reviewed_by = $3, reviewed_at = now(), decision_idempotency_key = $4
      WHERE driver_id = $1 AND category_slug = $2 AND status = 'active'
      RETURNING status, reviewed_at`,
    [input.driverId, input.categorySlug, input.adminId, input.idempotencyKey],
  );
  return result.rows[0] ?? null;
}

export interface DriverCategoryDecisionState {
  readonly status: DriverCategoryEligibilityStatus;
  readonly decisionIdempotencyKey: string | null;
  readonly reviewedAt: string | null;
}

/** Só para o serviço compor a resposta idempotente quando grant/revoke não afeta linha nenhuma (já no estado pedido). */
export async function findDriverCategoryDecisionState(db: Queryable, driverId: string, categorySlug: string): Promise<DriverCategoryDecisionState | null> {
  const result = await db.query<{ status: DriverCategoryEligibilityStatus; decision_idempotency_key: string | null; reviewed_at: Date | null }>(
    `SELECT status, decision_idempotency_key, reviewed_at FROM driver_category_eligibility WHERE driver_id = $1 AND category_slug = $2`,
    [driverId, categorySlug],
  );
  const row = result.rows[0];
  return row ? { status: row.status, decisionIdempotencyKey: row.decision_idempotency_key, reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null } : null;
}
