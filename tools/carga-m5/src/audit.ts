/**
 * As quatro consultas de auditoria do §11 (`docs/plano-m5.md`). Cada uma lê o banco direto — nunca o placar
 * que os robôs guardaram em memória — porque o que importa é o que ACONTECEU de verdade nas tabelas, não o
 * que o código do robô acha que fez.
 *
 * `createdBefore` (opcional) escopa a consulta por tempo: usado para separar a RODADA PRINCIPAL (200
 * pedidos, índices intactos — meta 0) da FASE DE MUTAÇÃO (índices derrubados de propósito, meta > 0) sem
 * apagar nenhuma linha de uma tabela só de acréscimo (I7) nem misturar os dois relatórios.
 */
import type { Pool } from 'pg';

export interface AuditRow {
  readonly [key: string]: unknown;
}

export interface AuditResult {
  readonly name: string;
  readonly description: string;
  readonly violations: readonly AuditRow[];
}

export interface AuditOptions {
  readonly createdBefore?: Date;
  /** Restringe a UM conjunto de corridas (fase de mutação: só as corridas daquele cenário isolado). */
  readonly tripIds?: readonly string[];
}

function timeClause(column: string, createdBefore: Date | undefined, paramIndex: number): { clause: string; param?: Date } {
  if (!createdBefore) return { clause: '' };
  return { clause: ` AND ${column} < $${paramIndex}`, param: createdBefore };
}

export async function auditA1(pool: Pool, opts: AuditOptions = {}): Promise<AuditResult> {
  const params: unknown[] = [];
  let where = `to_status = 'driver_assigned' AND actor_type = 'driver'`;
  if (opts.tripIds) {
    params.push(opts.tripIds);
    where += ` AND trip_id = ANY($${params.length}::uuid[])`;
  }
  if (opts.createdBefore) {
    params.push(opts.createdBefore);
    where += ` AND created_at < $${params.length}`;
  }
  const { rows } = await pool.query<AuditRow>(
    `SELECT trip_id, actor_id AS driver_id, count(*) AS assignments
       FROM trip_events
      WHERE ${where}
      GROUP BY trip_id, actor_id
     HAVING count(*) > 1`,
    params,
  );
  return {
    name: 'A1',
    description: 'toda resposta 200 de aceite casa com exatamente UM evento → driver_assigned daquele motorista (nenhum trip_id+driver_id com mais de um)',
    violations: rows,
  };
}

export async function auditA2(pool: Pool, opts: AuditOptions = {}): Promise<AuditResult> {
  const params: unknown[] = [];
  let where = `to_status IN ('driver_assigned', 'searching_driver')`;
  if (opts.tripIds) {
    params.push(opts.tripIds);
    where += ` AND trip_id = ANY($${params.length}::uuid[])`;
  }
  if (opts.createdBefore) {
    params.push(opts.createdBefore);
    where += ` AND created_at < $${params.length}`;
  }
  const { rows } = await pool.query<AuditRow>(
    `WITH ordered AS (
       SELECT trip_id, to_status, created_at,
              LAG(to_status) OVER (PARTITION BY trip_id ORDER BY created_at, id) AS prev_to_status
         FROM trip_events
        WHERE ${where}
     )
     SELECT trip_id, count(*) AS back_to_back_assignments
       FROM ordered
      WHERE to_status = 'driver_assigned' AND prev_to_status = 'driver_assigned'
      GROUP BY trip_id`,
    params,
  );
  return {
    name: 'A2',
    description: 'entre dois driver_assigned da MESMA corrida sempre há uma devolução do motorista (nenhum driver_assigned seguido de driver_assigned)',
    violations: rows,
  };
}

export async function auditA3(pool: Pool, opts: AuditOptions = {}): Promise<AuditResult> {
  const params: unknown[] = [];
  let where = `to_status = 'driver_assigned' AND actor_type = 'driver'`;
  if (opts.tripIds) {
    params.push(opts.tripIds);
    where += ` AND trip_id = ANY($${params.length}::uuid[])`;
  }
  if (opts.createdBefore) {
    params.push(opts.createdBefore);
    where += ` AND created_at < $${params.length}`;
  }
  const { rows } = await pool.query<AuditRow>(
    `WITH assigned AS (
       SELECT trip_id, actor_id AS driver_id, created_at AS start_at
         FROM trip_events
        WHERE ${where}
     ),
     -- end_at tem de olhar a tabela TODA (sem o filtro de "assigned" acima): o próximo evento da MESMA
     -- corrida, qualquer que seja o to_status, é quem fecha a janela de "corrida ativa" deste motorista.
     -- Um LEAD() sobre o conjunto já filtrado por to_status = driver_assigned erra: cada corrida só tem
     -- UMA linha nesse conjunto, então LEAD nunca vê nada e toda janela pareceria aberta para sempre.
     windows AS (
       SELECT a.trip_id, a.driver_id, a.start_at,
              (SELECT min(e.created_at) FROM trip_events e WHERE e.trip_id = a.trip_id AND e.created_at > a.start_at) AS end_at
         FROM assigned a
     )
     SELECT a.driver_id, a.trip_id AS trip_a, b.trip_id AS trip_b,
            a.start_at AS a_start, coalesce(a.end_at, 'infinity') AS a_end,
            b.start_at AS b_start, coalesce(b.end_at, 'infinity') AS b_end
       FROM windows a
       JOIN windows b ON a.driver_id = b.driver_id AND a.trip_id < b.trip_id
      WHERE a.start_at < coalesce(b.end_at, 'infinity') AND b.start_at < coalesce(a.end_at, 'infinity')`,
    params,
  );
  return {
    name: 'A3',
    description: 'nenhum motorista com intervalos de corrida ATIVA sobrepostos (reconstruídos de trip_events, não só o estado atual)',
    violations: rows,
  };
}

export async function auditA4(pool: Pool, opts: AuditOptions = {}): Promise<AuditResult> {
  const params: unknown[] = [];
  let tripFilter = '';
  let timeFilter = '';
  if (opts.tripIds) {
    params.push(opts.tripIds);
    tripFilter = ` AND o.trip_id = ANY($${params.length}::uuid[])`;
  }
  if (opts.createdBefore) {
    params.push(opts.createdBefore);
    timeFilter = ` AND o.created_at < $${params.length}`;
  }
  const { rows } = await pool.query<AuditRow>(
    `WITH accepted AS (
       SELECT o.trip_id, o.id AS offer_id, o.created_at,
              LAG(o.created_at) OVER (PARTITION BY o.trip_id ORDER BY o.created_at, o.id) AS prev_created_at
         FROM trip_offers o
        WHERE o.status = 'accepted'${tripFilter}${timeFilter}
     )
     SELECT a.trip_id, a.offer_id, a.prev_created_at, a.created_at
       FROM accepted a
      WHERE a.prev_created_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM trip_events e
           WHERE e.trip_id = a.trip_id AND e.to_status = 'searching_driver'
             AND e.created_at > a.prev_created_at AND e.created_at < a.created_at
        )`,
    params,
  );
  return {
    name: 'A4',
    description: 'nenhuma corrida com duas ofertas accepted na MESMA rodada (a segunda só vale se a corrida voltou a searching_driver entre as duas)',
    violations: rows,
  };
}

export async function runAllAudits(pool: Pool, opts: AuditOptions = {}): Promise<readonly AuditResult[]> {
  return [await auditA1(pool, opts), await auditA2(pool, opts), await auditA3(pool, opts), await auditA4(pool, opts)];
}
