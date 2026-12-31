/**
 * Camada de dados do login com Google (`docs/plano-login-google.md` §2.2/§2.4, migração 0059, fatia V1):
 * desafios de uso único (nonce, ticket de cadastro, ticket de vínculo) e o vínculo `account_federated_identities`.
 * Toda regra de uso único/validade mora em `consume_google_challenge()` (0059); aqui só se chama.
 */
import type { AccountSummary, AccountType } from '../domain/auth.js';
import { BirthDateRejectedError, EmailTakenError, PublicIdCollisionError, type Queryable, type RegisteredAccount } from './identity-repository.js';

export type GoogleChallengePurpose = 'nonce' | 'signup' | 'link';

interface AccountRow { id: string; public_id: string; full_name: string; account_type: AccountType }
function toSummary(row: AccountRow): AccountSummary {
  return { id: row.id, publicId: row.public_id, fullName: row.full_name, accountType: row.account_type };
}

/** `POST /v1/auth/google/nonce`: emite o nonce do seletor de contas (purpose `'nonce'`, sem `subject` nem `account_id`). */
export async function issueNonceChallenge(
  db: Queryable,
  input: { accountType: AccountType; challengeHash: string; expiresAt: Date },
): Promise<void> {
  await db.query(
    `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, expires_at) VALUES ('nonce', $1, $2, $3)`,
    [input.accountType, input.challengeHash, input.expiresAt],
  );
}

/** `signup_required`: amarra `sub` + e-mail verificado do Google (nunca o do app) + tipo da conta. */
export async function issueSignupTicket(
  db: Queryable,
  input: { accountType: AccountType; challengeHash: string; subject: string; email: string; expiresAt: Date },
): Promise<void> {
  await db.query(
    `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, subject, email, expires_at)
     VALUES ('signup', $1, $2, $3, $4, $5)`,
    [input.accountType, input.challengeHash, input.subject, input.email, input.expiresAt],
  );
}

/** `link_required`: amarra `sub` + a conta COM senha já existente a que o vínculo se destina. */
export async function issueLinkTicket(
  db: Queryable,
  input: { accountType: AccountType; challengeHash: string; subject: string; accountId: string; expiresAt: Date },
): Promise<void> {
  await db.query(
    `INSERT INTO google_auth_challenges (purpose, account_type, challenge_hash, subject, account_id, expires_at)
     VALUES ('link', $1, $2, $3, $4, $5)`,
    [input.accountType, input.challengeHash, input.subject, input.accountId, input.expiresAt],
  );
}

export type ChallengeOutcome = 'ok' | 'not_found' | 'used' | 'expired';
export interface ConsumedChallenge {
  readonly outcome: ChallengeOutcome;
  readonly id: string | null;
  readonly accountId: string | null;
  readonly subject: string | null;
  readonly email: string | null;
  readonly accountType: AccountType | null;
}

/** Confere e CONSOME (uso único) um desafio — `consume_google_challenge()` (0059). */
export async function consumeChallenge(db: Queryable, purpose: GoogleChallengePurpose, challengeHash: string): Promise<ConsumedChallenge> {
  const result = await db.query<{ outcome: ChallengeOutcome; id: string | null; account_id: string | null; subject: string | null; email: string | null; account_type: AccountType | null }>(
    `SELECT outcome, id, account_id, subject, email, account_type FROM consume_google_challenge($1, $2)`,
    [purpose, challengeHash],
  );
  const row = result.rows[0]!;
  return { outcome: row.outcome, id: row.id, accountId: row.account_id, subject: row.subject, email: row.email, accountType: row.account_type };
}

export interface PeekedChallenge {
  readonly accountId: string | null;
  readonly subject: string | null;
  readonly email: string | null;
  readonly accountType: AccountType;
}

/**
 * Olha um ticket (`signup`/`link`) SEM consumir — nunca `'nonce'` aqui (esse continua só `consumeChallenge`,
 * de uso único imediato). `SELECT` nunca foi revogado de `vuumbora_api` nesta tabela (0059 §8 só mexe em
 * DELETE/TRUNCATE/UPDATE), então isto não pede GRANT novo.
 *
 * Usado por `completeSignup`/`linkWithReservation` para validar telefone/data/consentimento (ou senha) ANTES
 * de tocar no ticket: um erro corrigível não pode queimar o ticket — só `consumeChallenge`, chamado DENTRO da
 * transação de sucesso, faz isso (e aí sim decide a corrida entre dois `complete`/`link` simultâneos).
 */
export async function peekChallenge(db: Queryable, purpose: GoogleChallengePurpose, challengeHash: string): Promise<PeekedChallenge | null> {
  const result = await db.query<{ account_id: string | null; subject: string | null; email: string | null; account_type: AccountType }>(
    `SELECT account_id, subject, email, account_type FROM google_auth_challenges
      WHERE purpose = $1 AND challenge_hash = $2 AND used_at IS NULL AND expires_at > now()`,
    [purpose, challengeHash],
  );
  const row = result.rows[0];
  return row ? { accountId: row.account_id, subject: row.subject, email: row.email, accountType: row.account_type } : null;
}

/** Vínculo já existente para este `sub` NESTE tipo de conta (`afi_provider_subject_key`, 0059). */
export async function findIdentityBySubject(db: Queryable, accountType: AccountType, subject: string): Promise<{ accountId: string } | null> {
  const result = await db.query<{ account_id: string }>(
    `SELECT account_id FROM account_federated_identities WHERE provider = 'google' AND account_type = $1 AND provider_subject = $2`,
    [accountType, subject],
  );
  return result.rows[0] ? { accountId: result.rows[0].account_id } : null;
}

export interface FederatedIdentity { readonly subject: string; readonly emailAtLink: string; readonly linkedAt: Date }

/** O vínculo Google desta conta, se houver — usado por `GET /me` (`signInMethods.google`) e pelo reauth do `delete-account`. */
export async function findIdentityByAccountId(db: Queryable, accountId: string): Promise<FederatedIdentity | null> {
  const result = await db.query<{ provider_subject: string; email_at_link: string; linked_at: Date }>(
    `SELECT provider_subject, email_at_link, linked_at FROM account_federated_identities WHERE account_id = $1 AND provider = 'google'`,
    [accountId],
  );
  const row = result.rows[0];
  return row ? { subject: row.provider_subject, emailAtLink: row.email_at_link, linkedAt: row.linked_at } : null;
}

/** `account_credentials` tem linha para esta conta? (`signInMethods.password`, `GET /me`). */
export async function hasPasswordCredential(db: Queryable, accountId: string): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM account_credentials WHERE account_id = $1`, [accountId]);
  return (result.rowCount ?? 0) > 0;
}

/** Grava o vínculo novo (cadastro OU vínculo manual). Roda na transação do chamador. */
export async function insertIdentity(
  db: Queryable,
  input: { accountId: string; accountType: AccountType; subject: string; emailAtLink: string },
): Promise<void> {
  await db.query(
    `INSERT INTO account_federated_identities (account_id, account_type, provider, provider_subject, email_at_link)
     VALUES ($1, $2, 'google', $3, $4)`,
    [input.accountId, input.accountType, input.subject, input.emailAtLink],
  );
}

export async function touchIdentityLastUsed(db: Queryable, accountId: string): Promise<void> {
  await db.query(`UPDATE account_federated_identities SET last_used_at = now() WHERE account_id = $1`, [accountId]);
}

export interface AccountGoogleState {
  readonly account: AccountSummary;
  readonly status: string;
  readonly emailVerified: boolean;
  readonly hasPassword: boolean;
}

/**
 * Estado da conta (verificada ou não, bloqueada ou não, com ou sem senha) pelo e-mail que o Google devolveu —
 * decide entre `signup_required` (sem conta ainda, ou conta pendente — tratada como "sem conta") e
 * `link_required` (conta ativa e verificada, com senha).
 */
export async function findAccountStateByEmail(db: Queryable, accountType: AccountType, email: string): Promise<AccountGoogleState | null> {
  const result = await db.query<AccountRow & { status: string; email_verified_at: Date | null; has_password: boolean }>(
    `SELECT a.id, a.public_id, a.full_name, a.account_type, a.status, a.email_verified_at,
            EXISTS (SELECT 1 FROM account_credentials c WHERE c.account_id = a.id) AS has_password
       FROM accounts a WHERE a.account_type = $1 AND a.email = $2`,
    [accountType, email],
  );
  const row = result.rows[0];
  return row ? { account: toSummary(row), status: row.status, emailVerified: row.email_verified_at !== null, hasPassword: row.has_password } : null;
}

/** Estado da conta por id (reauth do `delete-account` pelo Google, e conferência do `link`). */
export async function findAccountStateById(db: Queryable, accountId: string): Promise<AccountGoogleState | null> {
  const result = await db.query<AccountRow & { status: string; email_verified_at: Date | null; has_password: boolean }>(
    `SELECT a.id, a.public_id, a.full_name, a.account_type, a.status, a.email_verified_at,
            EXISTS (SELECT 1 FROM account_credentials c WHERE c.account_id = a.id) AS has_password
       FROM accounts a WHERE a.id = $1`,
    [accountId],
  );
  const row = result.rows[0];
  return row ? { account: toSummary(row), status: row.status, emailVerified: row.email_verified_at !== null, hasPassword: row.has_password } : null;
}

const MAX_REGISTER_ATTEMPTS = 6;

/**
 * `POST /v1/auth/google/complete`: cria a conta JÁ com `email_verified_at = now()` (o Google provou o e-mail) e
 * SEM linha em `account_credentials` (§2.4: conta só-Google não tem senha). Mesmo laço de
 * `insertOrReclaimAccount` (identity-repository.ts): substitui uma conta pendente (nunca verificada) do mesmo
 * (tipo, e-mail) via `reclaim_unverified_account` (0020); conta já verificada = corrida (alguém verificou por
 * senha entre o ticket e este `complete`) e vira `EmailTakenError` — o app volta a `POST /google`, que agora
 * acha o vínculo e devolve `link_required`.
 */
export async function insertOrReclaimGoogleAccount(
  db: Queryable,
  input: { accountType: AccountType; email: string; fullName: string; phone: string | null; birthDate: string },
): Promise<RegisteredAccount> {
  try {
    let reclaimed = false;
    for (let attempt = 0; attempt < MAX_REGISTER_ATTEMPTS; attempt += 1) {
      const inserted = await db.query<AccountRow>(
        `INSERT INTO accounts (account_type, email, full_name, phone, birth_date, email_verified_at)
         VALUES ($1, $2, $3, $4, $5::date, now())
         ON CONFLICT (account_type, email) DO NOTHING
         RETURNING id, public_id, full_name, account_type`,
        [input.accountType, input.email, input.fullName, input.phone, input.birthDate],
      );
      const created = inserted.rows[0];
      if (created) return { account: toSummary(created), reclaimed };

      const replaced = await db.query<{ ok: boolean }>(`SELECT reclaim_unverified_account($1, $2) AS ok`, [input.accountType, input.email]);
      if (replaced.rows[0]!.ok) {
        reclaimed = true;
        continue;
      }
      const current = await db.query<{ status: string; email_verified_at: Date | null }>(
        `SELECT status, email_verified_at FROM accounts WHERE account_type = $1 AND email = $2`,
        [input.accountType, input.email],
      );
      const row = current.rows[0];
      if (row && (row.status !== 'active' || row.email_verified_at !== null)) throw new EmailTakenError();
    }
    throw new Error('google_register_reclaim_contention');
  } catch (err) {
    if (err instanceof EmailTakenError) throw err;
    const { code, constraint, column } = err as { code?: string; constraint?: string; column?: string };
    if (code === '23514' && constraint === 'accounts_birth_date_min_age') throw new BirthDateRejectedError('underage');
    if (code === '23514' && (constraint === 'accounts_birth_date_not_future' || constraint === 'accounts_birth_date_plausible')) throw new BirthDateRejectedError('invalid');
    if (code === '23502' && column === 'birth_date') throw new BirthDateRejectedError('invalid');
    if (code === '23505' && constraint === 'accounts_type_email_key') throw new EmailTakenError();
    if (code === '23505' && constraint === 'accounts_public_id_key') throw new PublicIdCollisionError();
    throw err;
  }
}
