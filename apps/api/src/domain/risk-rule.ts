/**
 * Regras puras das configurações do antifraude (`risk_rules`, migração 0051) — fase A3
 * (`docs/arquitetura-antifraude-e-fila-lgpd.md` §A3/§A6). Sem I/O.
 *
 * `RISK_RULE_CODES`/`RiskRuleCode` moram aqui (não em `services/risk-sweep-service.ts`, que os definia até
 * A3): a varredura é SERVIÇO e importa de domínio, nunca o contrário — o catálogo fechado de códigos é
 * dado de domínio (espelha `risk_rules_code_valid`, 0051), reaproveitado pela rota/validação E pela
 * varredura.
 *
 * `threshold`/`window_hours`/`hold_hours` NUNCA têm limiar de negócio aqui — as faixas abaixo são as MESMAS
 * do CHECK do banco (0051: `risk_rules_threshold_range` > 0, `risk_rules_window_hours_range` > 0,
 * `risk_rules_hold_hours_range` 1..168), nunca um valor "recomendado"; o número que o dono escolhe fica
 * sempre em `risk_rules`, nunca no repositório (R2 do documento).
 */
import { stepUpSchema, type StepUpInput } from './step-up.js';

export const RISK_RULE_CODES = [
  'ACC_MULTI_REGISTER_IP', 'ACC_SHARED_INSTALLATION', 'ACC_TOKEN_REUSE', 'ACC_LOGIN_FAILURE_SPREAD',
  'PAX_CANCEL_AFTER_ACCEPT', 'PAX_QUOTE_FLOOD', 'PAX_RATING_ABUSE', 'DRV_CANCEL_AFTER_ACCEPT',
  'DRV_PICKUP_CODE_EXHAUSTED', 'DRV_DISTANCE_MISMATCH', 'PAIR_REPEATED_SHORT_TRIPS', 'DRV_SAFETY_ALERTS',
  'APP_SHARED_PHONE', 'VEH_PLATE_REUSED',
] as const;
export type RiskRuleCode = (typeof RISK_RULE_CODES)[number];

export const RISK_RULE_ACTIONS = ['signal', 'case', 'hold'] as const;
export type RiskRuleAction = (typeof RISK_RULE_ACTIONS)[number];

/** Teto do tipo `BIGINT` do Postgres (`risk_rules.config_version`) — mesma magnitude de PG-51. */
const MAX_POSTGRES_BIGINT = 9223372036854775807n;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseRuleCode(value: unknown): RiskRuleCode | null {
  return typeof value === 'string' && (RISK_RULE_CODES as readonly string[]).includes(value) ? (value as RiskRuleCode) : null;
}

/** `?expectedConfigVersion` (string de só dígitos; `BigInt` sem limite, por isso a magnitude é checada à parte). */
export function parseExpectedConfigVersion(raw: unknown): bigint | null {
  if (typeof raw !== 'string' || !/^[0-9]{1,19}$/.test(raw)) return null;
  const value = BigInt(raw);
  return value <= MAX_POSTGRES_BIGINT ? value : null;
}

export interface RiskRulePatchInput {
  readonly action?: RiskRuleAction;
  readonly enabled?: boolean;
  readonly threshold?: number;
  readonly windowHours?: number;
  readonly holdHours?: number;
  readonly expectedConfigVersion: bigint;
  readonly stepUp?: StepUpInput;
}

/**
 * `POST /v1/admin/risk/rules/:code` (§A6). `expectedConfigVersion` é SEMPRE obrigatório aqui (diferente das
 * outras configurações do painel, que o aceitam opcional) — uma regra de antifraude controla contenção
 * automática; salvar "por cima" de uma mudança concorrente sem notar é mais caro aqui do que em
 * `dispatch_settings`. `null` = `400 validation_failed`.
 */
export function parseRulePatchBody(body: unknown): RiskRulePatchInput | null {
  if (!isRecord(body)) return null;
  const { action, enabled, threshold, windowHours, holdHours, expectedConfigVersion, stepUp } = body;

  const patch: {
    action?: RiskRuleAction; enabled?: boolean; threshold?: number; windowHours?: number; holdHours?: number; stepUp?: StepUpInput;
  } = {};

  if (action !== undefined) {
    if (typeof action !== 'string' || !(RISK_RULE_ACTIONS as readonly string[]).includes(action)) return null;
    patch.action = action as RiskRuleAction;
  }
  if (enabled !== undefined) {
    if (typeof enabled !== 'boolean') return null;
    patch.enabled = enabled;
  }
  if (threshold !== undefined) {
    if (typeof threshold !== 'number' || !Number.isInteger(threshold) || threshold <= 0) return null;
    patch.threshold = threshold;
  }
  if (windowHours !== undefined) {
    if (typeof windowHours !== 'number' || !Number.isInteger(windowHours) || windowHours <= 0) return null;
    patch.windowHours = windowHours;
  }
  if (holdHours !== undefined) {
    if (typeof holdHours !== 'number' || !Number.isInteger(holdHours) || holdHours < 1 || holdHours > 168) return null;
    patch.holdHours = holdHours;
  }
  if (Object.keys(patch).length === 0) return null;

  const version = parseExpectedConfigVersion(expectedConfigVersion);
  if (version === null) return null;

  if (stepUp !== undefined) {
    const parsedStepUp = stepUpSchema.safeParse(stepUp);
    if (!parsedStepUp.success) return null;
    patch.stepUp = parsedStepUp.data;
  }

  return { ...patch, expectedConfigVersion: version };
}

/** O estado relevante de UMA regra para decidir step-up — nunca o objeto inteiro (§A6 só fala de `action`/`enabled`). */
export interface RiskRuleHoldState {
  readonly action: RiskRuleAction;
  readonly enabled: boolean;
}

/**
 * Step-up (§A6): "sim quando a regra PASSA a ter efeito de contenção (`action` vira `hold`, ou `enabled`
 * liga uma regra em `hold`); não nos demais casos". Em termos de estado resultante: vigia a TRANSIÇÃO para
 * `enabled=true AND action='hold'` — nunca o estado resultante isolado (desligar uma `hold` ou mudar um
 * NÚMERO sem tocar `action`/`enabled` não precisa de reautenticação).
 */
export function ruleHoldBecomesActive(current: RiskRuleHoldState, patch: Pick<RiskRulePatchInput, 'action' | 'enabled'>): boolean {
  const wasActive = current.enabled && current.action === 'hold';
  const nextAction = patch.action ?? current.action;
  const nextEnabled = patch.enabled ?? current.enabled;
  const willBeActive = nextEnabled && nextAction === 'hold';
  return willBeActive && !wasActive;
}
