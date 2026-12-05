/**
 * Expurgo parametrizado da fila LGPD e do antifraude — fase L5
 * (`docs/arquitetura-antifraude-e-fila-lgpd.md` §B9, item "Prazos de guarda... JU-12/14/18/19/27").
 * Mesmo molde de `identity-retention.ts`: roda com a credencial DONA do banco (não a da API — o papel
 * `vuumbora_api` não tem DELETE em `privacy_requests`/`risk_signals`/`risk_cases`/`risk_holds`, 0050/0051),
 * em lotes para não segurar lock longo.
 *
 * DIFERENÇA DELIBERADA com `identity-retention.ts`: aquele módulo já tem prazo decidido (ou provisório, mas
 * seguro de rodar sempre) e corre com `DEFAULT_RETENTION` sem ninguém pedir. ESTE módulo NASCE DESLIGADO —
 * o prazo de guarda de pedidos, sinais e casos é justamente o item que o advogado ainda não respondeu
 * (JU-12/14/18/19/27, §B9: "ligar em produção espera o parecer"). Por isso não existe aqui um
 * `DEFAULT_..._RETENTION` com `enabled: true`: `enabled` é um campo OBRIGATÓRIO da política (sem valor
 * default no tipo) e, enquanto for `false`, a função devolve zero sem rodar NENHUMA consulta — falha
 * fechado por construção, não por disciplina de quem chama.
 *
 * ======================================================================
 * O que é apagado, e por quê:
 *
 * - `privacy_requests`: só pedidos em estado TERMINAL (`fulfilled`, `partially_fulfilled`, `refused`,
 *   `withdrawn` — a lista fechada de `privacy_requests_closed_consistent`, 0050) cujo `closed_at` passou do
 *   prazo. Pedido ainda ABERTO nunca é tocado, nem se `created_at` for antigo — o titular pode estar
 *   esperando resposta, e apagar o registro do próprio exercício do direito seria o oposto do que a LGPD
 *   pede.
 *   A linha some por `DELETE` direto (nunca por UPDATE/escrubagem de campo): `requester_email` e
 *   `description` (dado pessoal, comentário da 0050) saem junto, por construção.
 *
 * - `privacy_request_events`: NUNCA um `DELETE FROM privacy_request_events` direto aqui — a trilha é
 *   append-only até para o dono (`privacy_request_events_block_mutation`, 0050) e só sai por CASCADE
 *   (`ON DELETE CASCADE` na FK para `privacy_requests`) quando o PEDIDO-pai é apagado acima. "Escrubável,
 *   não apagável à toa" (0050, comentário da tabela): a trilha não tem prazo PRÓPRIO nesta fase — ela vive
 *   e morre com o pedido que explica. Não há aqui nenhuma tentativa de zerar `note` isoladamente (exigiria
 *   abrir uma exceção nova no gatilho, no molde da anonimização de `fare_quotes`/0037 — registrado como
 *   pendência conhecida, não inventado nesta fatia).
 *
 * - `risk_signals`: sinal com `created_at` além do prazo, DESDE QUE não esteja amarrado a um caso ainda
 *   ABERTO ou EM ANÁLISE (`case_id IS NULL OR` o caso já `resolved`) — um sinal é evidência; apagar
 *   evidência de um caso que ainda está sendo decidido destrói o que o humano está analisando.
 *
 * - `risk_cases` / `risk_holds`: só caso `resolved` com `resolved_at` além do prazo, e SEM contenção ainda
 *   vigente-por-liberar (`risk_holds.released_at IS NULL` — mesmo que o caso já tenha sido resolvido, uma
 *   contenção sem `released_at` preenchido significa que ninguém confirmou o fim dela: preservar até
 *   alguém agir, nunca apagar por trás). `risk_holds.case_id` é `NOT NULL REFERENCES risk_cases` SEM
 *   `ON DELETE` (0051) — por isso as contenções do caso saem PRIMEIRO, em um `DELETE` próprio, e só depois
 *   o caso; do contrário o `DELETE` do caso quebra com `23503` (FK). "O que risk_holds exigir por
 *   integridade": é exatamente isto — nunca uma política de prazo própria para holds, só o que a exclusão
 *   do caso-pai obriga.
 *
 * `admin_audit_log` NUNCA entra aqui (regra fixa, sem parâmetro — trigger de inviolabilidade, 0012).
 * ======================================================================
 */
import type { Pool } from 'pg';

export interface LgpdQueueRetentionPolicy {
  /** Interruptor mestre. `false` (ou ausente) = a função não roda NENHUM DELETE. Só o dono liga, depois do parecer. */
  readonly enabled: boolean;
  /**
   * `privacy_requests` em estado terminal: dias desde `closed_at`.
   * PROVISÓRIO — depende do parecer sobre JU-12/14/18/19/27 (§B9). Hoje usa 180 dias (6 meses, mesma
   * analogia de `identity-retention.ts.accessLogDays`) só para não propor "para sempre" enquanto a
   * resposta não chega; revisar quando ela vier.
   */
  readonly privacyRequestsDays: number;
  /** `risk_signals`: dias desde `created_at`. PROVISÓRIO — mesma pendência (JU-18, §A8 "Prazo de guarda de sinais e casos"). */
  readonly riskSignalsDays: number;
  /** `risk_cases` (e os `risk_holds` que a integridade do caso exigir): dias desde `resolved_at`. PROVISÓRIO — mesma pendência. */
  readonly riskCasesDays: number;
}

export interface LgpdQueueRetentionReport {
  readonly enabled: boolean;
  readonly privacyRequests: number;
  readonly riskSignals: number;
  readonly riskHolds: number;
  readonly riskCases: number;
}

/** Zero apagado, mestre desligado — o valor que `runLgpdQueueRetention` devolve sem tocar o banco. */
export const DISABLED_REPORT: LgpdQueueRetentionReport = {
  enabled: false, privacyRequests: 0, riskSignals: 0, riskHolds: 0, riskCases: 0,
};

const BATCH = 5000;

async function deleteInBatches(pool: Pool, table: string, idColumn: string, where: string, params: unknown[]): Promise<number> {
  let total = 0;
  for (;;) {
    const result = await pool.query(
      `DELETE FROM ${table} WHERE ${idColumn} IN (SELECT ${idColumn} FROM ${table} WHERE ${where} LIMIT ${BATCH})`,
      params,
    );
    const n = result.rowCount ?? 0;
    total += n;
    if (n < BATCH) return total;
  }
}

function checkPolicy(policy: LgpdQueueRetentionPolicy): void {
  if (typeof policy.enabled !== 'boolean') throw new Error('lgpd_queue_retention_policy_invalid:enabled');
  for (const name of ['privacyRequestsDays', 'riskSignalsDays', 'riskCasesDays'] as const) {
    const value = policy[name];
    if (!Number.isInteger(value) || value < 1) throw new Error(`lgpd_queue_retention_policy_invalid:${name}`);
  }
}

export async function runLgpdQueueRetention(pool: Pool, policy: LgpdQueueRetentionPolicy): Promise<LgpdQueueRetentionReport> {
  checkPolicy(policy);
  if (!policy.enabled) return DISABLED_REPORT;

  const days = (n: number) => `${n} days`;

  const privacyRequests = await deleteInBatches(
    pool, 'privacy_requests', 'id',
    `status IN ('fulfilled', 'partially_fulfilled', 'refused', 'withdrawn') AND closed_at < now() - $1::interval`,
    [days(policy.privacyRequestsDays)],
  );

  const riskSignals = await deleteInBatches(
    pool, 'risk_signals', 'id',
    `created_at < now() - $1::interval
       AND (case_id IS NULL OR case_id IN (SELECT id FROM risk_cases c WHERE c.status = 'resolved'))`,
    [days(policy.riskSignalsDays)],
  );

  // risk_holds ANTES de risk_cases: case_id é NOT NULL REFERENCES risk_cases sem ON DELETE (0051) — apagar
  // o caso sem apagar antes as contenções dele quebra com 23503. Nunca toca contenção sem released_at
  // preenchido (vigente-por-liberar), mesmo que o caso já esteja resolved há tempo.
  const riskHolds = await deleteInBatches(
    pool, 'risk_holds', 'id',
    `case_id IN (
       SELECT rc.id FROM risk_cases rc
        WHERE rc.status = 'resolved' AND rc.resolved_at < now() - $1::interval
          AND NOT EXISTS (SELECT 1 FROM risk_holds h2 WHERE h2.case_id = rc.id AND h2.released_at IS NULL)
     )`,
    [days(policy.riskCasesDays)],
  );

  const riskCases = await deleteInBatches(
    pool, 'risk_cases', 'id',
    `status = 'resolved' AND resolved_at < now() - $1::interval
       AND NOT EXISTS (SELECT 1 FROM risk_holds h WHERE h.case_id = risk_cases.id AND h.released_at IS NULL)`,
    [days(policy.riskCasesDays)],
  );

  return { enabled: true, privacyRequests, riskSignals, riskHolds, riskCases };
}
