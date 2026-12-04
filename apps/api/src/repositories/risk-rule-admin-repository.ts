/**
 * Acesso a dados das regras do antifraude (`risk_rules`, migração 0051) para o PAINEL — fase A3
 * (`docs/arquitetura-antifraude-e-fila-lgpd.md` §A6).
 */
import type { Pool, PoolClient } from 'pg';
import type { RiskRuleAction, RiskRuleCode } from '../domain/risk-rule.js';

type Queryable = Pool | PoolClient;

export interface RiskRuleRow {
  readonly code: RiskRuleCode;
  readonly action: RiskRuleAction;
  readonly enabled: boolean;
  readonly threshold: number | null;
  readonly windowHours: number | null;
  readonly holdHours: number | null;
  readonly configVersion: string;
  readonly updatedBy: string | null;
  readonly updatedAt: string;
}

interface RiskRuleSqlRow {
  code: RiskRuleCode; action: RiskRuleAction; enabled: boolean; threshold: number | null; window_hours: number | null;
  hold_hours: number | null; config_version: string; updated_by: string | null; updated_at: string;
}

function mapRow(row: RiskRuleSqlRow): RiskRuleRow {
  return {
    code: row.code, action: row.action, enabled: row.enabled, threshold: row.threshold, windowHours: row.window_hours,
    holdHours: row.hold_hours, configVersion: row.config_version, updatedBy: row.updated_by, updatedAt: row.updated_at,
  };
}

const COLUMNS = `code, action, enabled, threshold, window_hours, hold_hours, config_version, updated_by, updated_at`;

/** `GET /v1/admin/risk/rules` — o catálogo FECHADO inteiro (14 linhas, sempre as mesmas desde a 0051), por código. */
export async function listRiskRules(db: Queryable): Promise<readonly RiskRuleRow[]> {
  const result = await db.query<RiskRuleSqlRow>(`SELECT ${COLUMNS} FROM risk_rules ORDER BY code`);
  return result.rows.map(mapRow);
}

export async function findRiskRule(db: Queryable, code: RiskRuleCode): Promise<RiskRuleRow | null> {
  const result = await db.query<RiskRuleSqlRow>(`SELECT ${COLUMNS} FROM risk_rules WHERE code = $1`, [code]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

export interface RiskRulePatch {
  readonly action?: RiskRuleAction;
  readonly enabled?: boolean;
  readonly threshold?: number;
  readonly windowHours?: number;
  readonly holdHours?: number;
  /** Sempre o admin da sessão (nunca do corpo) — audita quem mudou o parâmetro. */
  readonly updatedBy: string;
}

export type UpdateRiskRuleOutcome =
  | { readonly kind: 'ok'; readonly row: RiskRuleRow }
  | { readonly kind: 'not_found' }
  /** `expectedConfigVersion` não bate — outra aba salvou primeiro. */
  | { readonly kind: 'conflict' }
  /** Gatilho/CHECK recusou (23514): `risk_rules_enabled_requires_config` (liga sem threshold/window_hours) ou
   * `risk_rules_hold_requires_duration` (`action='hold'` sem `holdHours`) — o serviço traduz pelo `constraint`. */
  | { readonly kind: 'rejected'; readonly constraint: string | null };

interface PgError { code?: string; constraint?: string }

/**
 * `UPDATE ... WHERE code = $1 AND config_version = $N` — SET dinâmico só com as colunas do GRANT da 0051
 * (nunca com texto do cliente: a lista é SEMPRE fixa, abaixo). `config_version` é coluna REAL (não
 * calculada como em `ride_categories`) — o gatilho `bump_config_version` (0039/0051) incrementa a cada
 * UPDATE; a comparação é direto na coluna.
 */
export async function updateRiskRule(db: Queryable, code: RiskRuleCode, patch: RiskRulePatch, expectedConfigVersion: bigint): Promise<UpdateRiskRuleOutcome> {
  const columns: Readonly<Record<keyof Omit<RiskRulePatch, 'updatedBy'>, string>> = {
    action: 'action', enabled: 'enabled', threshold: 'threshold', windowHours: 'window_hours', holdHours: 'hold_hours',
  };
  const entries = (Object.entries(patch) as [keyof RiskRulePatch, unknown][]).filter(([field]) => field !== 'updatedBy');
  const setParts = entries.map(([field], i) => `${columns[field as keyof typeof columns]} = $${i + 3}`);
  setParts.push(`updated_by = $2`);
  const values: unknown[] = [code, patch.updatedBy, ...entries.map(([, v]) => v), expectedConfigVersion];

  const sql = `UPDATE risk_rules SET ${setParts.join(', ')} WHERE code = $1 AND config_version = $${values.length}`;
  try {
    const result = await db.query(sql, values);
    if (result.rowCount === 0) {
      const exists = await findRiskRule(db, code);
      if (!exists) return { kind: 'not_found' };
      return { kind: 'conflict' };
    }
  } catch (err) {
    const pg = typeof err === 'object' && err !== null ? (err as PgError) : {};
    if (pg.code === '23514') return { kind: 'rejected', constraint: pg.constraint ?? null };
    throw err;
  }
  const row = await findRiskRule(db, code);
  return { kind: 'ok', row: row! };
}
