/**
 * `push_device_tokens` (migração 0062, M5 fatia C13). Camada fina: SQL puro, sem decisão de negócio — quem
 * decide QUANDO registrar/apagar é a rota (`routes/devices-push-route.ts`) e quem decide o que ENVIAR é
 * `services/push-notification-service.ts`.
 */
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

/**
 * Teto de aparelhos por conta (achado 3 da revisão do Órion na C13) — a MESMA constante do `upsert_push_device_token`
 * da migração 0062 (lá é quem de fato IMPÕE o teto, apagando o mais antigo no 11º; aqui é a segunda linha de
 * defesa, por `LIMIT`, que também é o que limita a concorrência do envio — `services/push-notification-service.ts`
 * nunca manda para mais que isto de uma vez).
 */
export const MAX_PUSH_DEVICE_TOKENS_PER_ACCOUNT = 10;

export type PushPlatform = 'android' | 'ios';
export type PushAccountType = 'passenger' | 'driver';

export interface PushDeviceTokenRow {
  readonly platform: PushPlatform;
  readonly pushToken: string;
}

/**
 * Registra o token OU o move para esta conta (`upsert_push_device_token`, 0062 — UPSERT por `push_token`,
 * que é a chave de unicidade: "token que muda de conta sai da anterior").
 */
export async function upsertPushDeviceToken(
  db: Queryable,
  input: { readonly accountId: string; readonly accountType: PushAccountType; readonly platform: PushPlatform; readonly pushToken: string },
): Promise<void> {
  await db.query(`SELECT upsert_push_device_token($1, $2, $3, $4)`, [input.accountId, input.accountType, input.platform, input.pushToken]);
}

/** Apaga o token desta conta (logout do app). `true` = havia uma linha para apagar. */
export async function deletePushDeviceTokenForAccount(db: Queryable, accountId: string, pushToken: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM push_device_tokens WHERE account_id = $1 AND push_token = $2`, [accountId, pushToken]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * Apaga pelo VALOR do token, sem exigir a conta — usado só por `push-notification-service.ts` quando o FCM
 * responde "não registrado"/"token inválido": a conta de quem enviou já é a dona do token no momento do
 * envio, mas se o token mudou de dono ENTRE o envio e a resposta (upsert de outra conta chegou no meio), a
 * exclusão por valor ainda é segura — o token errado continuaria errado para qualquer conta.
 */
export async function deletePushDeviceTokenByValue(db: Queryable, pushToken: string): Promise<void> {
  await db.query(`DELETE FROM push_device_tokens WHERE push_token = $1`, [pushToken]);
}

/**
 * Todos os aparelhos vivos desta conta — quem envia o push itera esta lista. `LIMIT` no número da conta
 * nunca deveria ser atingido (o `upsert_push_device_token` da 0062 já apaga o mais antigo no 11º), mas é a
 * segunda linha de defesa: mesmo que a trava do banco falhasse por algum motivo, o envio nunca dispara para
 * mais que `MAX_PUSH_DEVICE_TOKENS_PER_ACCOUNT` aparelhos de uma vez.
 */
export async function findPushTokensForAccount(db: Queryable, accountId: string): Promise<readonly PushDeviceTokenRow[]> {
  const result = await db.query<{ platform: PushPlatform; push_token: string }>(
    `SELECT platform, push_token FROM push_device_tokens WHERE account_id = $1 ORDER BY updated_at DESC LIMIT $2`,
    [accountId, MAX_PUSH_DEVICE_TOKENS_PER_ACCOUNT],
  );
  return result.rows.map((row) => ({ platform: row.platform, pushToken: row.push_token }));
}
