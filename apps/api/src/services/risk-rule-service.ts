/**
 * Regra de negócio das configurações do antifraude (`risk_rules`, migração 0051) — fase A3
 * (`docs/arquitetura-antifraude-e-fila-lgpd.md` §A3/§A6). Mesmo molde de `admin-operations-settings-service.ts`
 * (step-up CONDICIONAL antes de qualquer escrita, auditoria na mesma transação do UPDATE).
 *
 * Step-up (§A6): só quando a mudança faz a regra PASSAR a ter `enabled=true AND action='hold'` — decidido
 * por `ruleHoldBecomesActive` (domínio, sem I/O) contra o estado ATUAL da linha, lido aqui ANTES do UPDATE
 * (não dá para o schema decidir isso sozinho: só o serviço conhece o "antes"). Se a transição exige step-up
 * e o corpo não trouxe `stepUp`, a resposta é `step_up_required` — distinto de `step_up_failed` (stepUp
 * veio, mas o código/senha não bateu): o front precisa diferenciar "peça o 2FA" de "o 2FA que veio está errado".
 *
 * Nenhum limiar de negócio é escolhido aqui — os valores vêm sempre do corpo da requisição (painel), nunca
 * de uma constante deste arquivo (R2 do documento).
 */
import type { Pool, PoolClient } from 'pg';
import type { AdminUser } from '../domain/admin.js';
import type { RiskRuleCode, RiskRulePatchInput } from '../domain/risk-rule.js';
import { ruleHoldBecomesActive } from '../domain/risk-rule.js';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import * as repo from '../repositories/risk-rule-admin-repository.js';
import type { RiskRuleRow } from '../repositories/risk-rule-admin-repository.js';
import type { SettingsContext, StepUpFailure } from './admin-operations-settings-service.js';
import { verifyStepUp, type StepUpOutcome } from './admin-two-factor-service.js';

export type { SettingsContext, StepUpFailure };
export type { RiskRuleRow as RiskRuleView };

function runStepUp(pool: Pool, admin: AdminUser, stepUp: NonNullable<RiskRulePatchInput['stepUp']>, context: SettingsContext, purpose: string): Promise<StepUpOutcome> {
  if (!context.twoFactor) return Promise.resolve({ kind: 'two_factor_unavailable' });
  return verifyStepUp(pool, admin, stepUp, { ipAddress: context.ipAddress }, context.twoFactor, purpose);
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

// =====================================================================================================================
// GET /risk/rules — o catálogo fechado inteiro (14 linhas), por código.
// =====================================================================================================================

export async function listRiskRulesForAdmin(pool: Pool): Promise<readonly RiskRuleRow[]> {
  return repo.listRiskRules(pool);
}

// =====================================================================================================================
// POST /risk/rules/:code — step-up condicional (§A6) + auditoria na mesma transação.
// =====================================================================================================================

export type UpdateRiskRuleOutcome =
  | { readonly kind: 'ok'; readonly row: RiskRuleRow }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'conflict' }
  /** A mudança pede step-up (vira/liga `hold`) e o corpo não trouxe `stepUp` — front deve pedir o 2FA e reenviar. */
  | { readonly kind: 'step_up_required' }
  | { readonly kind: 'step_up_failed'; readonly failure: StepUpFailure }
  /** Gatilho/CHECK recusou (23514): `risk_rules_enabled_requires_config` (liga sem threshold/window_hours) ou
   * `risk_rules_hold_requires_duration` (`action='hold'` sem `holdHours`). */
  | { readonly kind: 'rejected'; readonly reason: 'enabled_requires_config' | 'hold_requires_duration' | 'other'; readonly constraint: string | null };

function classifyRejection(constraint: string | null): UpdateRiskRuleOutcome & { kind: 'rejected' } {
  if (constraint === 'risk_rules_enabled_requires_config') return { kind: 'rejected', reason: 'enabled_requires_config', constraint };
  if (constraint === 'risk_rules_hold_requires_duration') return { kind: 'rejected', reason: 'hold_requires_duration', constraint };
  return { kind: 'rejected', reason: 'other', constraint };
}

function toRepoPatch(patch: RiskRulePatchInput, updatedBy: string): repo.RiskRulePatch {
  return {
    updatedBy,
    ...(patch.action !== undefined ? { action: patch.action } : {}),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.threshold !== undefined ? { threshold: patch.threshold } : {}),
    ...(patch.windowHours !== undefined ? { windowHours: patch.windowHours } : {}),
    ...(patch.holdHours !== undefined ? { holdHours: patch.holdHours } : {}),
  };
}

/**
 * Ordem: 404 → step-up (ANTES de qualquer escrita: §A6) → `UPDATE ... WHERE config_version = $N` (409
 * `conflict` se outra aba salvou primeiro) → CHECK do banco (`rejected`) → audita na MESMA transação.
 */
export async function updateRiskRuleForAdmin(pool: Pool, admin: AdminUser, code: RiskRuleCode, patch: RiskRulePatchInput, context: SettingsContext): Promise<UpdateRiskRuleOutcome> {
  const current = await repo.findRiskRule(pool, code);
  if (!current) return { kind: 'not_found' };

  if (ruleHoldBecomesActive(current, patch)) {
    if (!patch.stepUp) return { kind: 'step_up_required' };
    const gate = await runStepUp(pool, admin, patch.stepUp, context, 'risk_rule.update');
    if (gate.kind !== 'ok') return { kind: 'step_up_failed', failure: gate };
  }

  return attempt<UpdateRiskRuleOutcome>(pool, async (client) => {
    const outcome = await repo.updateRiskRule(client, code, toRepoPatch(patch, admin.id), patch.expectedConfigVersion);
    if (outcome.kind === 'not_found') throw new Abort<UpdateRiskRuleOutcome>({ kind: 'not_found' });
    if (outcome.kind === 'conflict') throw new Abort<UpdateRiskRuleOutcome>({ kind: 'conflict' });
    if (outcome.kind === 'rejected') throw new Abort<UpdateRiskRuleOutcome>(classifyRejection(outcome.constraint));

    await insertAuditLog(client, {
      adminId: admin.id,
      // Nome fixo pela tabela do §A6 (não varia por campo, diferente de `ride_category.enabled/disabled`).
      action: 'risk_rule.updated',
      targetType: 'risk_rule',
      targetId: code,
      before: current,
      after: outcome.row,
      ipAddress: context.ipAddress,
    });
    return { kind: 'ok', row: outcome.row };
  });
}
