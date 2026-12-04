/**
 * Varredura periódica do antifraude básico (fatia A1 do `docs/arquitetura-antifraude-e-fila-lgpd.md`,
 * §A1/§A2/§A4/§A5/§A7). Cada regra em `risk_rules` (migração 0051) é uma consulta SQL contra dado que já
 * existe no banco; a regra DESLIGADA (`enabled = false`) nunca roda (AF8) e uma regra ligada SEM `threshold`
 * ou `window_hours` não pode rodar — o CHECK `risk_rules_enabled_requires_config` (0051) já impede que ela
 * fique habilitada sem os dois, e aqui a consulta nunca embute um limiar de negócio: todo `threshold`/
 * `window_hours` vem da linha, nunca de uma constante no código (R2 do documento — o repositório é público).
 *
 * A3 (`docs/arquitetura-antifraude-e-fila-lgpd.md` §A3): quando `action = 'hold'`, além de abrir/alimentar o
 * caso (como `case`), a varredura GRAVA `risk_holds` — só se o sujeito ainda não tiver uma contenção VIGENTE
 * do mesmo `kind` (nunca acumula uma por tique do trabalhador). `kind` deriva de `subjectKind`
 * ('passenger'→'no_new_trips', 'driver'→'no_new_offers'); `expires_at` é `now() + hold_hours` (sempre
 * presente quando `action='hold'` — `risk_rules_hold_requires_duration`, 0051, garante isso no banco). Quem
 * de fato FAZ a contenção valer (cotação recusar, despacho não oferecer) são os gatilhos/checagens da
 * migração 0053 — esta varredura só cria a linha.
 *
 * Janela idempotente (AF1): `window_start`/`window_end` não são "agora menos N horas" (mudaria a cada
 * execução e duplicaria sinal a cada tique do trabalhador) — são uma JANELA FIXA ("tumbling window") de
 * `window_hours`, alinhada à época Unix. Rodar duas vezes dentro da mesma janela cai no mesmo
 * `window_start` e a UNIQUE de `risk_signals` (rule_code, subject_account_id, window_start) absorve a
 * repetição via `ON CONFLICT DO NOTHING` — e só o que FOI inserido (não o que já existia) alimenta caso,
 * senão `signal_count` dobraria a cada tique.
 *
 * Alguns "cortes" usados abaixo (quantas tentativas de PIN contam como esgotado, que razão de distância é
 * "implausível", que duração é "curtíssima") são DEFINIÇÃO TÉCNICA do que é o evento observado — não são o
 * limiar de negócio do dono (esse é sempre `risk_rules.threshold`/`window_hours`, nunca hardcoded). É a
 * mesma categoria de `PICKUP_ATTEMPT_LIMIT = 5` que já existe em `trips/driver-service.ts`.
 *
 * `evidence` (JSONB) só leva números e IDs (UUID) — nunca texto livre, nunca IP (§A4). `assertSafeEvidence`
 * é o "montador de evidência" exigido pela AF9: recusa ANTES do INSERT, com teste unitário próprio.
 */
import type { Pool, PoolClient } from 'pg';
import { isUuid } from '../domain/driver-onboarding.js';
// A3: o catálogo de códigos virou domínio (`domain/risk-rule.ts`), reaproveitado pela rota de regras —
// reexportado aqui para não quebrar quem já importava daqui (nenhum consumidor hoje, conferido por grep).
import { RISK_RULE_CODES, type RiskRuleCode } from '../domain/risk-rule.js';
import { describeErrorForLog } from '../lib/safe-error.js';

export { RISK_RULE_CODES };
export type { RiskRuleCode };

export interface RiskSweepLog {
  info(obj: Record<string, unknown>): void;
  warn(obj: Record<string, unknown>): void;
}

export interface RiskSweepDeps {
  readonly pool: Pool;
  readonly log: RiskSweepLog;
}

export interface RiskSweepOptions {
  /** Instante de referência (padrão: o relógio do processo). Os testes fixam para controlar a janela. */
  readonly now?: Date;
}

export interface RiskSweepReport {
  readonly ran: boolean;
  readonly rulesEvaluated: number;
  readonly signalsCreated: number;
  readonly casesOpened: number;
  readonly casesUpdated: number;
  readonly holdsCreated: number;
  readonly evidenceRejected: number;
  readonly ruleFailures: number;
}

/** A3 (§A4): kind da contenção a partir do tipo do sujeito — o único mapeamento que existe no documento. */
function holdKindFor(subjectKind: 'passenger' | 'driver'): 'no_new_trips' | 'no_new_offers' {
  return subjectKind === 'passenger' ? 'no_new_trips' : 'no_new_offers';
}

const LOCK_KEY = 'vuumbora:risk-sweep';
/** "Esgotou o PIN" (mesmo corte de `trips/driver-service.ts#PICKUP_ATTEMPT_LIMIT`) — definição do evento, não limiar de negócio. */
const PICKUP_ATTEMPT_LIMIT = 5;
/** "Distância implausível": medida final a partir de 1,5× a cotada — definição do evento, não limiar de negócio. */
const DISTANCE_MISMATCH_RATIO = 1.5;
/** "Curtíssima": até 5 minutos — definição do evento (PAIR_REPEATED_SHORT_TRIPS), não limiar de negócio. */
const SHORT_TRIP_MAX_DURATION_S = 300;
/** "Nota mínima" na escala 1-5 — definição, não limiar. */
const MIN_RATING_STARS = 1;

export interface SubjectObservation {
  readonly subjectAccountId: string;
  readonly subjectKind: 'passenger' | 'driver';
  readonly observedValue: number;
  readonly evidence: Readonly<Record<string, unknown>>;
}

type RuleQuery = (client: PoolClient, windowStart: Date, windowEnd: Date, threshold: number) => Promise<SubjectObservation[]>;

/**
 * Só números finitos, IDs (UUID) ou listas de IDs passam. Rejeita texto livre e qualquer coisa no formato de
 * `ip_hash` (64 hex) — que não é UUID e por isso já cai na recusa genérica (AF9).
 */
export function assertSafeEvidence(evidence: Readonly<Record<string, unknown>>): void {
  for (const [key, value] of Object.entries(evidence)) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error(`evidence.${key}: número inválido`);
      continue;
    }
    if (typeof value === 'string') {
      if (!isUuid(value)) throw new Error(`evidence.${key}: só é permitido UUID ou número, nunca texto livre/IP`);
      continue;
    }
    if (Array.isArray(value)) {
      if (!value.every((item) => isUuid(item))) throw new Error(`evidence.${key}: lista só pode conter UUID`);
      continue;
    }
    throw new Error(`evidence.${key}: tipo não permitido (${typeof value})`);
  }
}

const rows = <T>(result: { rows: T[] }): T[] => result.rows;

const RULE_QUERIES: Record<RiskRuleCode, RuleQuery> = {
  // Várias contas criadas a partir do mesmo ip_hash na janela (§A1). Subject: cada conta do grupo.
  async ACC_MULTI_REGISTER_IP(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; subject_kind: 'passenger' | 'driver'; related_ids: string[]; total: number }>(
      `WITH clusters AS (
         SELECT ip_hash, array_agg(DISTINCT account_id) AS account_ids, count(DISTINCT account_id)::int AS total
           FROM access_log
          WHERE event = 'register' AND account_id IS NOT NULL AND ip_hash IS NOT NULL
            AND occurred_at >= $1 AND occurred_at < $2
          GROUP BY ip_hash
         HAVING count(DISTINCT account_id) >= $3
       )
       SELECT acc.id AS subject_account_id, acc.account_type AS subject_kind, c.account_ids AS related_ids, c.total AS total
         FROM clusters c JOIN accounts acc ON acc.id = ANY (c.account_ids)`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: row.subject_kind,
      observedValue: row.total,
      evidence: { relatedAccountCount: row.total, relatedAccountIds: row.related_ids.filter((id) => id !== row.subject_account_id) },
    }));
  },

  // O mesmo installation_id em várias contas (§A1).
  async ACC_SHARED_INSTALLATION(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; subject_kind: 'passenger' | 'driver'; related_ids: string[]; total: number }>(
      `WITH clusters AS (
         SELECT installation_id, array_agg(DISTINCT account_id) AS account_ids, count(DISTINCT account_id)::int AS total
           FROM devices
          WHERE revoked_at IS NULL AND last_seen_at >= $1 AND last_seen_at < $2
          GROUP BY installation_id
         HAVING count(DISTINCT account_id) >= $3
       )
       SELECT acc.id AS subject_account_id, acc.account_type AS subject_kind, c.account_ids AS related_ids, c.total AS total
         FROM clusters c JOIN accounts acc ON acc.id = ANY (c.account_ids)`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: row.subject_kind,
      observedValue: row.total,
      evidence: { relatedAccountCount: row.total, relatedAccountIds: row.related_ids.filter((id) => id !== row.subject_account_id) },
    }));
  },

  // Reuso de refresh token detectado repetidas vezes — protege a conta vítima (§A1).
  async ACC_TOKEN_REUSE(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; subject_kind: 'passenger' | 'driver'; total: number }>(
      `SELECT al.account_id AS subject_account_id, acc.account_type AS subject_kind, count(*)::int AS total
         FROM access_log al JOIN accounts acc ON acc.id = al.account_id
        WHERE al.event = 'token_reuse_detected' AND al.account_id IS NOT NULL
          AND al.occurred_at >= $1 AND al.occurred_at < $2
        GROUP BY al.account_id, acc.account_type
       HAVING count(*) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: row.subject_kind,
      observedValue: row.total,
      evidence: { reuseCount: row.total },
    }));
  },

  // Falhas de login na conta vindas de muitos ip_hash distintos — vítima provável (§A1). access_log já
  // grava account_id na falha quando a conta existe (identity-service.ts#loginWithReservation).
  async ACC_LOGIN_FAILURE_SPREAD(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; subject_kind: 'passenger' | 'driver'; total: number }>(
      `SELECT al.account_id AS subject_account_id, acc.account_type AS subject_kind, count(DISTINCT al.ip_hash)::int AS total
         FROM access_log al JOIN accounts acc ON acc.id = al.account_id
        WHERE al.event = 'login_failure' AND al.account_id IS NOT NULL AND al.ip_hash IS NOT NULL
          AND al.occurred_at >= $1 AND al.occurred_at < $2
        GROUP BY al.account_id, acc.account_type
       HAVING count(DISTINCT al.ip_hash) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: row.subject_kind,
      observedValue: row.total,
      evidence: { distinctIpCount: row.total },
    }));
  },

  // Passageiro cancela depois do aceite muitas vezes (§A1).
  async PAX_CANCEL_AFTER_ACCEPT(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; total: number }>(
      `SELECT passenger_id AS subject_account_id, count(*)::int AS total
         FROM trips
        WHERE cancelled_by = 'passenger' AND driver_id IS NOT NULL
          AND cancelled_at >= $1 AND cancelled_at < $2
        GROUP BY passenger_id
       HAVING count(*) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'passenger',
      observedValue: row.total,
      evidence: { cancelCount: row.total },
    }));
  },

  // Volume anormal de cotações por conta (§A1).
  async PAX_QUOTE_FLOOD(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; total: number }>(
      `SELECT account_id AS subject_account_id, count(*)::int AS total
         FROM fare_quotes
        WHERE created_at >= $1 AND created_at < $2
        GROUP BY account_id
       HAVING count(*) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'passenger',
      observedValue: row.total,
      evidence: { quoteCount: row.total },
    }));
  },

  // Passageiro dá nota mínima a muitos motoristas distintos (§A1).
  async PAX_RATING_ABUSE(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; total: number }>(
      `SELECT rater_id AS subject_account_id, count(DISTINCT ratee_id)::int AS total
         FROM trip_ratings
        WHERE stars = ${MIN_RATING_STARS} AND created_at >= $1 AND created_at < $2
        GROUP BY rater_id
       HAVING count(DISTINCT ratee_id) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'passenger',
      observedValue: row.total,
      evidence: { minRatingDistinctDrivers: row.total },
    }));
  },

  // Motorista cancela depois de aceitar muitas vezes (§A1).
  async DRV_CANCEL_AFTER_ACCEPT(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; total: number }>(
      `SELECT driver_id AS subject_account_id, count(*)::int AS total
         FROM trips
        WHERE cancelled_by = 'driver' AND driver_id IS NOT NULL
          AND cancelled_at >= $1 AND cancelled_at < $2
        GROUP BY driver_id
       HAVING count(*) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'driver',
      observedValue: row.total,
      evidence: { cancelCount: row.total },
    }));
  },

  // Motorista esgota as tentativas do PIN em corridas diferentes (§A1). PICKUP_ATTEMPT_LIMIT é a definição
  // de "esgotado" (driver-service.ts); o threshold da regra é quantas corridas esgotadas disparam o sinal.
  async DRV_PICKUP_CODE_EXHAUSTED(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; total: number }>(
      `WITH exhausted AS (
         SELECT trip_id, driver_id
           FROM trip_pickup_attempts
          WHERE created_at >= $1 AND created_at < $2
          GROUP BY trip_id, driver_id
         HAVING count(*) >= ${PICKUP_ATTEMPT_LIMIT}
       )
       SELECT driver_id AS subject_account_id, count(DISTINCT trip_id)::int AS total
         FROM exhausted
        GROUP BY driver_id
       HAVING count(DISTINCT trip_id) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'driver',
      observedValue: row.total,
      evidence: { exhaustedTripCount: row.total },
    }));
  },

  // Corrida concluída com distância medida muito acima da cotada (§A1). DISTANCE_MISMATCH_RATIO é a
  // definição de "implausível"; o threshold da regra é quantas corridas assim disparam o sinal.
  async DRV_DISTANCE_MISMATCH(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; total: number }>(
      `WITH mismatched AS (
         SELECT t.id AS trip_id, t.driver_id
           FROM trips t JOIN fare_quotes fq ON fq.id = t.fare_quote_id
          WHERE t.status = 'completed' AND t.driver_id IS NOT NULL
            AND t.completed_at >= $1 AND t.completed_at < $2
            AND t.final_distance_m IS NOT NULL
            AND t.final_distance_m >= fq.distance_m * ${DISTANCE_MISMATCH_RATIO}
       )
       SELECT driver_id AS subject_account_id, count(*)::int AS total
         FROM mismatched
        GROUP BY driver_id
       HAVING count(*) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'driver',
      observedValue: row.total,
      evidence: { mismatchedTripCount: row.total },
    }));
  },

  // O mesmo par com muitas corridas curtíssimas (§A1) — conluio. Os DOIS lados recebem sinal (o schema só
  // tem um subject_account_id por linha); cada lado traz o id do outro na evidência.
  async PAIR_REPEATED_SHORT_TRIPS(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; subject_kind: 'passenger' | 'driver'; other_id: string; total: number }>(
      `WITH short_trips AS (
         SELECT passenger_id, driver_id
           FROM trips
          WHERE status = 'completed' AND driver_id IS NOT NULL
            AND completed_at >= $1 AND completed_at < $2
            AND final_duration_s IS NOT NULL AND final_duration_s <= ${SHORT_TRIP_MAX_DURATION_S}
       ), pairs AS (
         SELECT passenger_id, driver_id, count(*)::int AS total
           FROM short_trips
          GROUP BY passenger_id, driver_id
         HAVING count(*) >= $3
       )
       SELECT passenger_id AS subject_account_id, 'passenger' AS subject_kind, driver_id AS other_id, total FROM pairs
       UNION ALL
       SELECT driver_id AS subject_account_id, 'driver' AS subject_kind, passenger_id AS other_id, total FROM pairs`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: row.subject_kind,
      observedValue: row.total,
      evidence: { shortTripCount: row.total, pairAccountId: row.other_id },
    }));
  },

  // Alertas de segurança contra o mesmo motorista vindos de passageiros distintos (§A1) — SEGURANÇA, não
  // fraude: a ação recomendada (§A2) é 'case' de prioridade ALTA, decidida no orquestrador (runRiskSweep).
  async DRV_SAFETY_ALERTS(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; total: number }>(
      `SELECT t.driver_id AS subject_account_id, count(DISTINCT a.raised_by_id)::int AS total
         FROM trip_safety_alerts a JOIN trips t ON t.id = a.trip_id
        WHERE a.raised_by_role = 'passenger' AND t.driver_id IS NOT NULL
          AND a.created_at >= $1 AND a.created_at < $2
        GROUP BY t.driver_id
       HAVING count(DISTINCT a.raised_by_id) >= $3`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'driver',
      observedValue: row.total,
      evidence: { distinctAlertRaiserCount: row.total },
    }));
  },

  // Mesmo telefone em candidaturas/contas de motorista diferentes (§A1). LIMITE CONHECIDO: só alcança o
  // lado que JÁ tem conta vinculada (drivers.account_id) — candidatura pendente sem conta não tem
  // subject_account_id para gravar (risk_signals exige FK para accounts). Duas candidaturas pendentes com
  // o mesmo telefone, nenhuma delas motorista ainda, não geram sinal nesta fatia.
  async APP_SHARED_PHONE(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; total: number }>(
      `WITH phone_counts AS (
         SELECT phone, count(*)::int AS total
           FROM (
             SELECT phone FROM driver_applications WHERE phone IS NOT NULL
             UNION ALL
             SELECT phone FROM accounts WHERE account_type = 'driver' AND phone IS NOT NULL AND status <> 'deleted'
           ) all_phones
          GROUP BY phone
         HAVING count(*) >= $3
       )
       SELECT DISTINCT d.account_id AS subject_account_id, pc.total AS total
         FROM driver_applications da
         JOIN phone_counts pc ON pc.phone = da.phone
         JOIN drivers d ON d.application_id = da.id
        WHERE da.created_at >= $1 AND da.created_at < $2`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'driver',
      observedValue: row.total,
      evidence: { sharedPhoneCount: row.total },
    }));
  },

  // Placa já usada por outro motorista (§A1) — histórico, não só veículo ativo.
  async VEH_PLATE_REUSED(client, windowStart, windowEnd, threshold) {
    const result = await client.query<{ subject_account_id: string; related_ids: string[]; total: number }>(
      `WITH plate_drivers AS (
         SELECT plate, array_agg(DISTINCT driver_id) AS driver_ids, count(DISTINCT driver_id)::int AS total
           FROM vehicles
          GROUP BY plate
         HAVING count(DISTINCT driver_id) >= $3
       )
       SELECT v.driver_id AS subject_account_id, pd.driver_ids AS related_ids, pd.total AS total
         FROM vehicles v JOIN plate_drivers pd ON pd.plate = v.plate
        WHERE v.created_at >= $1 AND v.created_at < $2`,
      [windowStart, windowEnd, threshold],
    );
    return rows(result).map((row) => ({
      subjectAccountId: row.subject_account_id,
      subjectKind: 'driver',
      observedValue: row.total,
      evidence: { relatedDriverCount: row.total, relatedDriverIds: row.related_ids.filter((id) => id !== row.subject_account_id) },
    }));
  },
};

interface RuleRow {
  readonly code: RiskRuleCode;
  readonly action: 'signal' | 'case' | 'hold';
  readonly threshold: number;
  readonly window_hours: number;
  /** Só NOT NULL quando `action='hold'` (`risk_rules_hold_requires_duration`, 0051) — NULL em signal/case. */
  readonly hold_hours: number | null;
}

/** Janela fixa ("tumbling window") alinhada à época — AF1: rodar de novo na mesma janela cai no mesmo `window_start`. */
function currentWindow(now: Date, windowHours: number): { windowStart: Date; windowEnd: Date } {
  const windowMs = windowHours * 60 * 60 * 1000;
  const bucketStartMs = Math.floor(now.getTime() / windowMs) * windowMs;
  return { windowStart: new Date(bucketStartMs), windowEnd: new Date(bucketStartMs + windowMs) };
}

/** `DRV_SAFETY_ALERTS` é segurança, não fraude: abre caso de prioridade ALTA (§A1, última observação da tabela). */
function casePriorityFor(ruleCode: RiskRuleCode): 'normal' | 'high' {
  return ruleCode === 'DRV_SAFETY_ALERTS' ? 'high' : 'normal';
}

export async function runRiskSweep(deps: RiskSweepDeps, options: RiskSweepOptions = {}): Promise<RiskSweepReport> {
  const now = options.now ?? new Date();
  const client = await deps.pool.connect();
  let locked = false;
  const zero: RiskSweepReport = { ran: false, rulesEvaluated: 0, signalsCreated: 0, casesOpened: 0, casesUpdated: 0, holdsCreated: 0, evidenceRejected: 0, ruleFailures: 0 };
  try {
    // Duas execuções ao mesmo tempo (tique do trabalhador + rodada manual) nunca varrem juntas (AF2).
    locked = (await client.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok`, [LOCK_KEY])).rows[0]!.ok;
    if (!locked) {
      deps.log.warn({ event: 'risk_sweep_already_running' });
      return zero;
    }

    const enabledRules = (
      await client.query<RuleRow>(`SELECT code, action, threshold, window_hours, hold_hours FROM risk_rules WHERE enabled`)
    ).rows;

    let signalsCreated = 0;
    let casesOpened = 0;
    let casesUpdated = 0;
    let holdsCreated = 0;
    let evidenceRejected = 0;
    let ruleFailures = 0;

    for (const rule of enabledRules) {
      const query = RULE_QUERIES[rule.code];
      // Defensivo: código desconhecido (futuro, ainda não coberto por esta varredura) não derruba a rodada.
      if (!query) continue;
      // threshold/window_hours NUNCA nulos aqui: risk_rules_enabled_requires_config (0051) garante os dois
      // presentes para toda linha com enabled = true.
      const { windowStart, windowEnd } = currentWindow(now, rule.window_hours);

      let observations: SubjectObservation[];
      try {
        observations = await query(client, windowStart, windowEnd, rule.threshold);
      } catch (err) {
        // Falha ABERTA para o produto, FECHADA para o alarme (§A5): uma regra que falha não afeta corrida
        // nenhuma (consulta de leitura) nem impede as demais regras de rodar.
        ruleFailures += 1;
        deps.log.warn({ event: 'risk_sweep_rule_failed', rule: rule.code, ...describeErrorForLog(err) });
        continue;
      }

      for (const observation of observations) {
        try {
          assertSafeEvidence(observation.evidence);
        } catch (err) {
          evidenceRejected += 1;
          deps.log.warn({ event: 'risk_sweep_evidence_rejected', rule: rule.code, ...describeErrorForLog(err) });
          continue;
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO risk_signals (rule_code, subject_account_id, window_start, window_end, observed_value, threshold_applied, evidence)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
           ON CONFLICT (rule_code, subject_account_id, window_start) DO NOTHING
           RETURNING id`,
          [rule.code, observation.subjectAccountId, windowStart, windowEnd, observation.observedValue, rule.threshold, JSON.stringify(observation.evidence)],
        );
        const signalId = inserted.rows[0]?.id;
        // Já existia (varredura repetida na mesma janela, AF1): nada mais a fazer — alimentar o caso de novo
        // dobraria signal_count por um sinal que não é novo.
        if (!signalId) continue;
        signalsCreated += 1;

        if (rule.action === 'signal') continue;

        const priority = casePriorityFor(rule.code);
        const opened = await client.query<{ id: string }>(
          `INSERT INTO risk_cases (subject_account_id, subject_kind, priority, last_signal_at, signal_count)
           VALUES ($1, $2, $3, $4, 1)
           ON CONFLICT (subject_account_id) WHERE status <> 'resolved' DO NOTHING
           RETURNING id`,
          [observation.subjectAccountId, observation.subjectKind, priority, now],
        );
        let caseId = opened.rows[0]?.id;
        if (caseId) {
          casesOpened += 1;
        } else {
          const fed = await client.query<{ id: string }>(
            `UPDATE risk_cases
                SET signal_count = signal_count + 1, last_signal_at = $2,
                    priority = CASE WHEN $3 = 'high' THEN 'high' ELSE priority END
              WHERE subject_account_id = $1 AND status <> 'resolved'
          RETURNING id`,
            [observation.subjectAccountId, now, priority],
          );
          caseId = fed.rows[0]?.id;
          if (caseId) casesUpdated += 1;
        }

        if (caseId) {
          await client.query(`UPDATE risk_signals SET case_id = $2 WHERE id = $1`, [signalId, caseId]);
        }

        // A3: `action='hold'` também grava a contenção — só se o sujeito ainda não tiver uma VIGENTE do
        // mesmo `kind` (nunca acumula uma por tique do trabalhador rodando com a regra ligada há dias).
        if (caseId && rule.action === 'hold') {
          const kind = holdKindFor(observation.subjectKind);
          const active = await client.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM risk_holds
                WHERE subject_account_id = $1 AND kind = $2 AND released_at IS NULL AND expires_at > $3
             ) AS exists`,
            [observation.subjectAccountId, kind, now],
          );
          if (!active.rows[0]!.exists) {
            // hold_hours NUNCA nulo aqui: risk_rules_hold_requires_duration (0051) garante isso para toda
            // linha com action='hold'.
            // Cast explícito em TODAS as aparições de $5/$6 (lição registrada: Postgres herda, para a
            // segunda aparição do MESMO parâmetro posicional, o tipo decidido pela primeira — sem o cast
            // aqui, `$5 + (...)::interval` força `$5` a um tipo que a coluna `starts_at` (timestamptz)
            // recusa, 42P08).
            await client.query(
              `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, starts_at, expires_at)
               VALUES ($1, $2, $3, $4, $5::timestamptz, $5::timestamptz + ($6::int || ' hours')::interval)`,
              [caseId, observation.subjectAccountId, kind, rule.code, now, rule.hold_hours],
            );
            holdsCreated += 1;
          }
        }
      }
    }

    const report: RiskSweepReport = { ran: true, rulesEvaluated: enabledRules.length, signalsCreated, casesOpened, casesUpdated, holdsCreated, evidenceRejected, ruleFailures };
    deps.log.info({ event: 'risk_sweep_done', ...report });
    return report;
  } finally {
    if (locked) await client.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
