/**
 * Regra de negócio do login com Google, só para `passenger` (`docs/plano-login-google.md` §2.2/§3, fatia V1).
 * Sem HTTP aqui: recebe dados já validados e devolve resultados tipados que a rota traduz em status.
 *
 * O `sub` do ID token é o ÚNICO identificador que conta (§2.1): o e-mail só serve para achar conta existente e
 * decidir entre `signed_in` / `signup_required` / `link_required`, nunca para autenticar sozinho. O nonce e os
 * dois tickets (cadastro, vínculo) são os mesmos desafios de uso único da migração 0059
 * (`google_auth_challenges`, `consume_google_challenge`): o hash salvo é HMAC com o MESMO pepper da identidade
 * normal (`AuthConfig.pepper`), nunca o valor em claro.
 */
import type { Pool } from 'pg';
import type { AccountSummary, AccountType, DeviceInput } from '../domain/auth.js';
import { normalizeOptionalPhone } from '../domain/auth.js';
import { checkBirthDate } from '../domain/birth-date.js';
import type { CurrentLegal } from '../domain/legal.js';
import type { AuthConfig } from '../lib/auth-config.js';
import { reserveAppBcrypt, withBcryptReservation, type BcryptReservation } from '../lib/bcrypt-pool.js';
import type { GoogleIdTokenVerifier } from '../lib/google-id-token-verifier.js';
import { LOGIN_FAILURE_MEMORY_HOURS } from '../lib/progressive-delay.js';
import { hmacHex, newOpaqueToken } from '../lib/token-crypto.js';
import {
  consumeChallenge, findAccountStateByEmail, findAccountStateById, findIdentityByAccountId, findIdentityBySubject,
  insertIdentity, insertOrReclaimGoogleAccount, issueLinkTicket, issueNonceChallenge, issueSignupTicket, peekChallenge, touchIdentityLastUsed,
} from '../repositories/google-auth-repository.js';
import {
  BirthDateRejectedError, EmailTakenError, findAccountProfileById, findPasswordHash, insertAccessLog,
  recordLoginSuccess, reserveDelayedAttempt,
} from '../repositories/identity-repository.js';
import { ConsentOutdatedError, insertConsents } from '../repositories/legal-repository.js';
import type { LegalConfig } from '../lib/legal-config.js';
import { getDummyHash, openSession, type AuthenticatedSession, type RequestContext } from './identity-service.js';
import { loadCurrentLegal } from './legal-service.js';

export { EmailTakenError };

/** Nonce do seletor: 5 min (teto do banco, `gac_ttl_valid`). Tickets (cadastro, vínculo): 15 min (idem). */
const NONCE_TTL_MS = 5 * 60 * 1000;
const TICKET_TTL_MS = 15 * 60 * 1000;
/** Reautenticação pelo Google no `delete-account` (§2.3): o `iat` do ID token não pode ter mais que isto. */
const GOOGLE_REAUTH_MAX_AGE_SECONDS = 5 * 60;
/** Folga para relógios levemente adiantados entre o aparelho/Google e este servidor. */
const CLOCK_SKEW_TOLERANCE_SECONDS = 60;

function nonceChallengeHash(config: AuthConfig, nonce: string): string {
  return hmacHex(config.pepper, `google:nonce:${nonce}`);
}
function signupChallengeHash(config: AuthConfig, ticket: string): string {
  return hmacHex(config.pepper, `google:signup:${ticket}`);
}
function linkChallengeHash(config: AuthConfig, ticket: string): string {
  return hmacHex(config.pepper, `google:link:${ticket}`);
}

export type NonceResult = { readonly kind: 'ok'; readonly nonce: string; readonly expiresAt: Date } | { readonly kind: 'provider_not_enabled' };

/** `POST /v1/auth/google/nonce`. */
export async function requestNonce(pool: Pool, config: AuthConfig, accountType: AccountType): Promise<NonceResult> {
  // Nesta frente só o passageiro usa Google (§2.2/§3.7 do plano); o motorista nem chega a gastar um nonce.
  if (accountType !== 'passenger') return { kind: 'provider_not_enabled' };
  const nonce = newOpaqueToken();
  const expiresAt = new Date(Date.now() + NONCE_TTL_MS);
  await issueNonceChallenge(pool, { accountType, challengeHash: nonceChallengeHash(config, nonce), expiresAt });
  return { kind: 'ok', nonce, expiresAt };
}

export type GoogleAuthResult =
  | { readonly kind: 'signed_in'; readonly session: AuthenticatedSession }
  | { readonly kind: 'signup_required'; readonly signupTicket: string; readonly signupTicketExpiresAt: Date; readonly profile: { readonly fullName: string; readonly email: string } }
  | { readonly kind: 'link_required'; readonly linkTicket: string; readonly linkTicketExpiresAt: Date; readonly email: string }
  /** Assinatura, `iss`, `aud`, `exp` ou nonce (inexistente/usado/vencido/de outro tipo de conta): SEMPRE a mesma resposta (§2.1/§2.2). */
  | { readonly kind: 'invalid_token' }
  | { readonly kind: 'email_unverified' }
  /** Conta com o vínculo já existente, mas bloqueada: mesma resposta do login de hoje (`401 invalid_credentials`). */
  | { readonly kind: 'blocked_account' }
  | { readonly kind: 'provider_not_enabled' };

/**
 * `POST /v1/auth/google`: verifica o ID token, consome o nonce e decide entre os três desfechos (§2.2). O
 * `email_verified` do token é conferido AQUI (não no verificador): é um erro com resposta DIFERENTE
 * (`403 google_email_unverified`), nunca misturado ao `401 invalid_google_token` genérico.
 */
export async function authenticateWithGoogle(
  pool: Pool,
  config: AuthConfig,
  verifier: GoogleIdTokenVerifier,
  input: { accountType: AccountType; idToken: string; nonce: string; device?: DeviceInput | undefined },
  ctx: RequestContext,
): Promise<GoogleAuthResult> {
  if (input.accountType !== 'passenger') return { kind: 'provider_not_enabled' };

  const verification = await verifier.verify(input.idToken);
  if (!verification.ok) return { kind: 'invalid_token' };
  const { token } = verification;

  // O claim `nonce` do TOKEN (cravado pelo Google na assinatura) tem que bater com o nonce do CORPO, ANTES de
  // consumir o desafio: sem isto, um ID token válido só roubado de outro contexto entraria casado com um nonce
  // recém-emitido para o atacante (replay) — mesma resposta genérica de token inválido, nunca distinta.
  if (!token.nonce || token.nonce !== input.nonce) return { kind: 'invalid_token' };

  // Consumo do nonce DEPOIS da assinatura E do claim: um token forjado ou com nonce trocado não gasta o
  // nonce de ninguém.
  const consumed = await consumeChallenge(pool, 'nonce', nonceChallengeHash(config, input.nonce));
  if (consumed.outcome !== 'ok' || consumed.accountType !== input.accountType) return { kind: 'invalid_token' };

  if (!token.emailVerified || !token.email) return { kind: 'email_unverified' };
  const email = token.email.trim().toLowerCase();

  const existing = await findIdentityBySubject(pool, input.accountType, token.sub);
  if (existing) {
    const state = await findAccountStateById(pool, existing.accountId);
    if (!state || state.status !== 'active') return { kind: 'blocked_account' };
    const session = await signInWithExistingIdentity(pool, config, state.account, input.device, ctx);
    return { kind: 'signed_in', session };
  }

  const state = await findAccountStateByEmail(pool, input.accountType, email);
  if (state?.emailVerified && state.hasPassword) {
    const expiresAt = new Date(Date.now() + TICKET_TTL_MS);
    const linkTicket = newOpaqueToken();
    await issueLinkTicket(pool, { accountType: input.accountType, challengeHash: linkChallengeHash(config, linkTicket), subject: token.sub, accountId: state.account.id, expiresAt });
    return { kind: 'link_required', linkTicket, linkTicketExpiresAt: expiresAt, email };
  }
  if (state?.emailVerified && !state.hasPassword) {
    // Inalcançável nesta fatia: toda conta verificada sem senha nasceria JÁ com o vínculo Google (`complete`),
    // e esse vínculo teria sido achado por `sub` acima. Não finge "conta nova" sobre uma conta de verdade.
    return { kind: 'blocked_account' };
  }

  // Sem conta, ou conta pendente (nunca verificada): o Google provou o e-mail, então "sem conta" para os dois —
  // `complete()` substitui a pendente (mesmo espírito de `reclaim_unverified_account`, I-4).
  const expiresAt = new Date(Date.now() + TICKET_TTL_MS);
  const signupTicket = newOpaqueToken();
  await issueSignupTicket(pool, { accountType: input.accountType, challengeHash: signupChallengeHash(config, signupTicket), subject: token.sub, email, expiresAt });
  return { kind: 'signup_required', signupTicket, signupTicketExpiresAt: expiresAt, profile: { fullName: token.name?.trim() ?? '', email } };
}

async function signInWithExistingIdentity(pool: Pool, config: AuthConfig, account: AccountSummary, device: DeviceInput | undefined, ctx: RequestContext): Promise<AuthenticatedSession> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await touchIdentityLastUsed(client, account.id);
    const session = await openSession(client, config, account, device, ctx);
    await insertAccessLog(client, { event: 'google_signin', accountId: account.id, deviceId: null, ...ctx });
    await client.query('COMMIT');
    return session;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface GoogleCompleteInput {
  readonly signupTicket: string;
  readonly fullName: string;
  readonly birthDate: string;
  readonly phone: string | undefined;
  readonly termsVersion: string;
  readonly privacyVersion: string;
  readonly device: DeviceInput | undefined;
}

export type GoogleCompleteResult =
  | { readonly kind: 'ok'; readonly session: AuthenticatedSession }
  | { readonly kind: 'ticket_invalid' }
  /** Corrida (§2.2): alguém verificou uma conta com senha neste e-mail entre o ticket e este `complete`. O app volta a `POST /google`, que agora acha `link_required`. */
  | { readonly kind: 'email_taken' }
  | { readonly kind: 'consent_unavailable' }
  | { readonly kind: 'consent_outdated'; readonly current: CurrentLegal }
  | { readonly kind: 'invalid_birth_date' }
  | { readonly kind: 'underage' }
  | { readonly kind: 'invalid_phone' };

/**
 * `POST /v1/auth/google/complete`: cria a conta (sem senha, já verificada) + o vínculo + o aceite, numa
 * transação.
 *
 * O ticket é só OLHADO (`peekChallenge`, sem marcar `used_at`) aqui fora: telefone/data/consentimento são
 * conferidos ANTES de tocar nele, para um erro CORRIGÍVEL (telefone/data inválidos, aceite desatualizado) não
 * queimar o ticket — a pessoa corrige e reenvia o MESMO ticket. A consumição de verdade
 * (`consumeChallenge(client, ...)`) só acontece DENTRO da transação de `createGoogleAccount`, como a primeira
 * escrita: se perder a corrida contra outro `complete` simultâneo com o mesmo ticket (outcome != 'ok'), a
 * transação desfaz tudo e devolve `ticket_invalid` — só um dos dois vence.
 */
export async function completeSignup(pool: Pool, config: AuthConfig, legal: LegalConfig | null, input: GoogleCompleteInput, ctx: RequestContext): Promise<GoogleCompleteResult> {
  const hash = signupChallengeHash(config, input.signupTicket);
  const ticket = await peekChallenge(pool, 'signup', hash);
  if (!ticket || !ticket.subject || !ticket.email || !ticket.accountType) return { kind: 'ticket_invalid' };
  const subject = ticket.subject;
  const email = ticket.email;
  const accountType = ticket.accountType;

  const age = checkBirthDate(input.birthDate);
  if (!age.ok) return age.reason === 'underage' ? { kind: 'underage' } : { kind: 'invalid_birth_date' };
  const phone = normalizeOptionalPhone(input.phone);
  if (!phone.ok) return { kind: 'invalid_phone' };

  const gate = await loadCurrentLegal(pool, legal, accountType);
  if (gate.kind === 'unavailable') return { kind: 'consent_unavailable' };
  if (gate.current.terms.version !== input.termsVersion || gate.current.privacy.version !== input.privacyVersion) {
    return { kind: 'consent_outdated', current: gate.current };
  }

  try {
    return await createGoogleAccount(pool, config, hash, { subject, email, accountType }, { ...input, phone: phone.value }, ctx);
  } catch (err) {
    if (err instanceof EmailTakenError) return { kind: 'email_taken' };
    if (err instanceof TicketLostRaceError) return { kind: 'ticket_invalid' };
    if (err instanceof BirthDateRejectedError) return err.reason === 'underage' ? { kind: 'underage' } : { kind: 'invalid_birth_date' };
    if (err instanceof ConsentOutdatedError) {
      const reread = await loadCurrentLegal(pool, legal, accountType);
      return reread.kind === 'ok' ? { kind: 'consent_outdated', current: reread.current } : { kind: 'consent_unavailable' };
    }
    throw err;
  }
}

/** Perdeu a corrida: outro `complete`/`link` simultâneo com o MESMO ticket consumiu primeiro. Interno — nunca escapa do serviço. */
class TicketLostRaceError extends Error {}

async function createGoogleAccount(
  pool: Pool,
  config: AuthConfig,
  challengeHash: string,
  ticket: { subject: string; email: string; accountType: AccountType },
  input: Omit<GoogleCompleteInput, 'phone'> & { phone: string | null },
  ctx: RequestContext,
): Promise<{ kind: 'ok'; session: AuthenticatedSession }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Primeira escrita da transação: consome o ticket AGORA. Se outro `complete` com o mesmo ticket venceu a
    // corrida entre o peek (fora) e aqui, o outcome não é mais 'ok' — desfaz tudo, vira `ticket_invalid`.
    const consumed = await consumeChallenge(client, 'signup', challengeHash);
    if (consumed.outcome !== 'ok') throw new TicketLostRaceError();

    const { account } = await insertOrReclaimGoogleAccount(client, {
      accountType: ticket.accountType, email: ticket.email, fullName: input.fullName, phone: input.phone, birthDate: input.birthDate,
    });
    await insertIdentity(client, { accountId: account.id, accountType: ticket.accountType, subject: ticket.subject, emailAtLink: ticket.email });
    await insertConsents(client, {
      accountId: account.id,
      items: [{ document: 'terms', version: input.termsVersion }, { document: 'privacy', version: input.privacyVersion }],
      ipHash: ctx.ipHash,
    });
    const session = await openSession(client, config, account, input.device, ctx);
    await insertAccessLog(client, { event: 'google_signup', accountId: account.id, deviceId: null, ...ctx });
    await client.query('COMMIT');
    return { kind: 'ok', session };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface GoogleLinkInput {
  readonly linkTicket: string;
  readonly password: string;
  readonly device?: DeviceInput | undefined;
}

export type GoogleLinkResult =
  | { readonly kind: 'ok'; readonly session: AuthenticatedSession; readonly email: string; readonly fullName: string }
  | { readonly kind: 'ticket_invalid' }
  | { readonly kind: 'wrong_password' }
  | { readonly kind: 'blocked'; readonly retryAfterSeconds: number };

/**
 * `POST /v1/auth/google/link`: confere a senha da conta amarrada ao ticket (mesma espera progressiva e o mesmo
 * par do login — tipo + e-mail + IP, §2.2) e, só se ela confere, grava o vínculo e abre a sessão.
 */
export async function linkAccount(pool: Pool, config: AuthConfig, input: GoogleLinkInput, ctx: RequestContext): Promise<GoogleLinkResult> {
  const dummyHash = await getDummyHash(config.bcryptCost);
  return withBcryptReservation(reserveAppBcrypt(ctx.bcryptOrigin ?? null), (bcrypt) => linkWithReservation(pool, config, input, ctx, bcrypt, dummyHash));
}

async function linkWithReservation(pool: Pool, config: AuthConfig, input: GoogleLinkInput, ctx: RequestContext, bcrypt: BcryptReservation, dummyHash: string): Promise<GoogleLinkResult> {
  // Só OLHA o ticket (sem consumir): senha errada ou 429 não pode queimá-lo — a pessoa tenta de novo com a
  // senha certa usando o MESMO ticket. A consumição de verdade é a primeira escrita da transação final, depois
  // que a senha já confere (ver abaixo) — mesmo desenho do `completeSignup`.
  const hash = linkChallengeHash(config, input.linkTicket);
  const ticket = await peekChallenge(pool, 'link', hash);
  if (!ticket || !ticket.accountId || !ticket.subject || !ticket.accountType) return { kind: 'ticket_invalid' };
  const accountId = ticket.accountId;
  const subject = ticket.subject;
  const accountType = ticket.accountType;

  const profile = await findAccountProfileById(pool, accountId);
  const state = await findAccountStateById(pool, accountId);
  if (!profile || !state) return { kind: 'ticket_invalid' };

  const pairHash = hmacHex(config.pepper, `${accountType}:${profile.email}|ip:${ctx.ipHash ?? '-'}`);
  const gate = await reserveDelayedAttempt(pool, { scope: 'login', identifierHash: pairHash, ipHash: ctx.ipHash, schedule: config.loginDelay, memoryHours: LOGIN_FAILURE_MEMORY_HOURS });
  if (!gate.allowed) {
    await insertAccessLog(pool, { event: 'login_blocked', accountId, deviceId: null, ...ctx });
    return { kind: 'blocked', retryAfterSeconds: gate.retryAfterSeconds };
  }

  const storedHash = await findPasswordHash(pool, accountId);
  const passwordOk = await bcrypt.compare(input.password, storedHash ?? dummyHash);
  if (!storedHash || !passwordOk || state.status !== 'active') {
    await insertAccessLog(pool, { event: 'login_failure', accountId, deviceId: null, ...ctx });
    return { kind: 'wrong_password' };
  }
  await recordLoginSuccess(pool, [pairHash], ctx.ipHash);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Primeira escrita: consome o ticket AGORA. Perdeu a corrida contra outro `link` simultâneo com o mesmo
    // ticket (outcome != 'ok') → desfaz tudo, vira `ticket_invalid` — só um dos dois vence.
    const consumed = await consumeChallenge(client, 'link', hash);
    if (consumed.outcome !== 'ok') {
      await client.query('ROLLBACK').catch(() => undefined);
      return { kind: 'ticket_invalid' };
    }
    await insertIdentity(client, { accountId, accountType, subject, emailAtLink: profile.email });
    const session = await openSession(client, config, state.account, input.device, ctx);
    await insertAccessLog(client, { event: 'google_linked', accountId, deviceId: null, ...ctx });
    await client.query('COMMIT');
    return { kind: 'ok', session, email: profile.email, fullName: profile.fullName };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    // Corrida: outra chamada concorrente já vinculou este Google (ou já tem vínculo) — nada de 500 por isso.
    if ((err as { code?: string }).code === '23505') return { kind: 'ticket_invalid' };
    throw err;
  } finally {
    client.release();
  }
}

export type GoogleReauthResult = { readonly kind: 'ok' } | { readonly kind: 'failed' };

/**
 * Reautenticação pelo Google no `delete-account` (§2.3): o `sub` do token tem que ser o do vínculo DESTA conta
 * e o token tem que ter sido emitido há menos de 5 min (`iat`). Sem espera progressiva própria (diferente da
 * senha): o `sub` é cravado pela assinatura do Google, não há o que adivinhar por tentativa e erro.
 */
export async function reauthenticateWithGoogle(
  pool: Pool, config: AuthConfig, verifier: GoogleIdTokenVerifier,
  accountId: string,
  input: { idToken: string; nonce: string },
  ctx: RequestContext,
): Promise<GoogleReauthResult> {
  // O tipo da conta vem do BANCO, nunca do corpo da requisição: é o que o `nonce` tem de bater (um nonce pedido
  // para `driver` não reautentica um passageiro, nem o contrário).
  const state = await findAccountStateById(pool, accountId);
  if (!state || state.status !== 'active') return { kind: 'failed' };
  const identity = await findIdentityByAccountId(pool, accountId);
  if (!identity) return { kind: 'failed' };

  const verification = await verifier.verify(input.idToken);
  if (!verification.ok) return { kind: 'failed' };
  const { token } = verification;

  // Mesma amarração do `/google`: claim `nonce` do token == nonce do corpo, ANTES de consumir o desafio.
  if (!token.nonce || token.nonce !== input.nonce) return { kind: 'failed' };

  const consumed = await consumeChallenge(pool, 'nonce', nonceChallengeHash(config, input.nonce));
  if (consumed.outcome !== 'ok' || consumed.accountType !== state.account.accountType) return { kind: 'failed' };

  if (token.sub !== identity.subject) return { kind: 'failed' };
  const ageSeconds = Date.now() / 1000 - token.issuedAt;
  if (ageSeconds > GOOGLE_REAUTH_MAX_AGE_SECONDS + CLOCK_SKEW_TOLERANCE_SECONDS || ageSeconds < -CLOCK_SKEW_TOLERANCE_SECONDS) return { kind: 'failed' };

  await insertAccessLog(pool, { event: 'google_reauth', accountId, deviceId: null, ...ctx });
  return { kind: 'ok' };
}
