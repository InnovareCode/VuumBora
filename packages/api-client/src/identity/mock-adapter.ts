/**
 * Adaptador `mock` da identidade: um "servidor" em memória que segue as MESMAS regras e os MESMOS códigos de erro do
 * contrato (docs/contrato-identidade-apps.md), para a UI poder ser construída e testada sem a API.
 *
 * Como garante "mesmos códigos": cada operação devolve uma resposta no formato do servidor (`status` + envelope) e
 * os erros passam por `apiErrorFromReply` — a MESMA função do adaptador `http`. Toda resposta sai com `origin: 'mock'`.
 *
 * O que reproduz: validações do cadastro (e-mail, senha 8-72 bytes, telefone, data de nascimento, 18 anos no fuso de
 * Natal, aceite), `email_taken` x substituição de conta não verificada, código de 6 dígitos com 5 tentativas
 * (`invalid_code` + `attemptsLeft`, `code_locked`, `code_expired`), teto de redefinição (`reset_locked`), login
 * (`invalid_credentials`, `email_not_verified`, espera progressiva `too_many_attempts` + `retryAfterSeconds`), tokens
 * rotativos (reuso do refresh revoga a família), `logout` idempotente, `logout-all`, `me`.
 * Termos e Política (M-2): `legalCurrent`, as versões exibidas no cadastro (`400 consent_required` se faltam,
 * `409 consent_outdated` + `error.current` se não são as vigentes), `consent` em `me` e o reaceite (`acceptConsents`).
 * O catálogo (`options.legal`) é o do MOCK: o cliente nunca o consulta por baixo dos panos, a tela tem de passar as
 * versões que renderizou. `sha256` (zeros) e `url` (`.invalid`) são fictícios: não há texto para baixar nem conferir.
 * O que NÃO reproduz: limites por IP/e-mail do servidor, e-mail de verdade, `503`, `requires_reacceptance=false`
 * (toda mudança de versão é material). O telefone é validado só pela contagem de dígitos (o servidor normaliza com
 * regras brasileiras).
 *
 * Código de verificação do mock: `123456` (configurável). Nunca é aceito pelo servidor real.
 *
 * Login com Google, fatia V1 (`docs/plano-login-google.md`): como não há SDK do Google aqui, o `idToken` do mock
 * NÃO é um JWT de verdade — é um JSON em texto puro, controlado por quem chama (a tela, ou o teste):
 *
 *   JSON.stringify({ sub: 'google-sub-qualquer', email: 'pessoa@gmail.com', emailVerified: true, name: 'Fulano', nonce: 'o-nonce-recebido-de-googleNonce' })
 *
 * `sub` identifica a "conta Google"; é o que decide `signed_in` (já existe vínculo com este `sub`) x
 * `link_required` (e-mail já tem conta com senha) x `signup_required` (nenhum dos dois). Forçar cada desfecho:
 *   - `signed_in`: use o MESMO `sub` de um `googleCompleteSignUp`/`googleLinkAccount` anterior;
 *   - `email_unverified`: `emailVerified: false`;
 *   - `invalid_token`: `idToken` que não é JSON válido (ou sem `sub`), `nonce` do JSON ausente/diferente do
 *     parâmetro `nonce` da chamada (mesma amarração do servidor real: a revisão I-1 exige bater ANTES de
 *     consumir o desafio — um mismatch aqui NÃO gasta o nonce emitido), OU reenviar um `nonce` já consumido;
 *   - `provider_not_enabled`: qualquer chamada nestas 4 rotas quando `accountType !== 'passenger'` (o mock do
 *     motorista recusa todas, como o servidor real nesta fatia).
 * `issuedAt` (opcional, epoch SEGUNDOS) simula o `iat` do token — só importa para a reautenticação pelo Google no
 * `delete-account`; omitido, o mock usa "agora". Nenhuma destas chaves soa como um JWT de verdade de propósito:
 * ninguém deveria confundir com o contrato HTTP real (que verifica a ASSINATURA do Google, nunca um JSON cru).
 *
 * Tickets de cadastro/vínculo (`signupTicket`/`linkTicket`) sobrevivem a um erro CORRIGÍVEL (telefone/data
 * inválidos, aceite desatualizado, senha errada): só são consumidos (removidos do mapa) no sucesso — mesma
 * correção da revisão I-2/I-3, espelhada aqui para a tela poder testar "corrige e reenvia o MESMO ticket" sem
 * precisar da API real.
 */
import { apiErrorFromReply, type ServerReply } from './errors';
import { LEGAL_VERSION_PATTERN } from './legal';
import { failWith, succeed } from './result';
import type {
  AccountSummary,
  AccountType,
  AccountWithConsent,
  AuthenticatedSession,
  ConsentStatus,
  CurrentLegal,
  DeleteAccountOutput,
  GoogleAuthPortResult,
  GoogleNonce,
  IdentityApi,
  LegalDocumentName,
  LegalDocumentView,
  RegisterOutput,
  ResendOutput,
  SessionTokens,
} from './types';
import type { Result } from '../index';

export interface MockIdentityOptions {
  /** Código de 6 dígitos que o "e-mail" do mock entrega. Padrão `123456`. */
  readonly verificationCode?: string;
  /** Atraso artificial por chamada, para a UI mostrar estados de carregamento. Padrão 0. */
  readonly latencyMs?: number;
  /** Relógio em ms (injetável nos testes). */
  readonly clock?: () => number;
  /**
   * Versões vigentes dos Termos e da Política NESTE mock (padrão `mock-1` nas duas). O mock lê o objeto a cada
   * chamada: para simular "o jurídico publicou uma versão nova", troque `terms`/`privacy` depois do cadastro e o
   * `me` passa a listar o aceite pendente.
   */
  readonly legal?: MockLegalVersions;
}

/** Mutável de propósito (ver `MockIdentityOptions.legal`). */
export interface MockLegalVersions {
  terms: string;
  privacy: string;
}

const LEGAL_DOCUMENTS: readonly LegalDocumentName[] = ['terms', 'privacy'];
const ACCESS_TTL_MS = 15 * 60 * 1000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_ATTEMPTS = 5;
/** Login com Google: nonce 5 min, tickets (cadastro/vínculo) 15 min — mesmos tetos do banco real (migração 0059). */
const GOOGLE_NONCE_TTL_MS = 5 * 60 * 1000;
const GOOGLE_TICKET_TTL_MS = 15 * 60 * 1000;
/** `delete-account` pelo Google (§2.3): o `iat` do token fake não pode ter mais que isto (+ folga de relógio). */
const GOOGLE_REAUTH_MAX_AGE_SECONDS = 5 * 60;
const GOOGLE_CLOCK_SKEW_TOLERANCE_SECONDS = 60;
const RESET_FAILURE_CEILING = 10;
const RESET_LOCK_SECONDS = 24 * 60 * 60;
const MAX_LOGIN_DELAY_SECONDS = 900;
const NATAL_UTC_OFFSET_MS = -3 * 60 * 60 * 1000; // America/Fortaleza: UTC-3 o ano todo

type Outcome<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly reply: ServerReply };

function reject(status: number, code: string, message: string, extras: Record<string, unknown> = {}): Outcome<never> {
  return { ok: false, reply: { status, body: { ok: false, error: { code, message, ...extras } } } };
}
const accept = <T>(data: T): Outcome<T> => ({ ok: true, data });

const INVALID_BODY = (): Outcome<never> => reject(400, 'invalid_body', 'Corpo da requisição inválido.');
/** O `400` do refresh malformado tem código PRÓPRIO (como a API): o genérico não prova que a sessão acabou (B5). */
const INVALID_REFRESH_BODY = (): Outcome<never> => reject(400, 'invalid_refresh_body', 'Corpo da requisição inválido.');

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const point = char.codePointAt(0) ?? 0;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  }
  return bytes;
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Mesma normalização do servidor (`apps/api/src/domain/phone.ts`): celular BR em E.164, aceita com ou sem DDI e com
 * ou sem o 9º dígito. Duplicada de propósito — paridade do mock com a API real (mesmo princípio de G2-G4): sem ela,
 * o mock aceitaria qualquer sequência de 10-13 dígitos e devolveria em `me()` um formato que a API real nunca manda.
 * `null` = não é um celular brasileiro plausível (mesmo `invalid_phone` da API).
 */
function normalizeBrazilianPhoneForMock(raw: string): string | null {
  const digitsOnly = raw.replace(/\D/g, '');
  if (!digitsOnly) return null;
  let national = digitsOnly;
  if (national.startsWith('55') && (national.length === 12 || national.length === 13)) national = national.slice(2);
  if (national.length === 10) national = `${national.slice(0, 2)}9${national.slice(2)}`;
  if (national.length !== 11) return null;
  const ddd = national.slice(0, 2);
  const subscriber = national.slice(2);
  if (!/^[1-9][1-9]$/.test(ddd)) return null;
  if (subscriber[0] !== '9') return null;
  return `+55${national}`;
}

interface CodeState {
  readonly code: string;
  attemptsLeft: number;
}

interface MockAccount {
  readonly id: string;
  readonly publicId: string;
  readonly fullName: string;
  readonly email: string;
  /** Opcional de verdade: `null` quando a conta não cadastrou celular — nunca `''`. */
  readonly phone: string | null;
  /** `"AAAA-MM-DD"`, a mesma que `checkBirthDate` validou no cadastro (espelha `AccountProfile.birthDate`). */
  readonly birthDate: string;
  /** `null` = conta só-Google (login com Google, fatia V1): sem linha de credencial, não entra por senha. */
  password: string | null;
  /** `sub` do Google vinculado a esta conta, ou `null`. Único por conta (um Google por conta, como no servidor). */
  googleSub: string | null;
  verified: boolean;
  verification: CodeState | null;
  reset: CodeState | null;
  resetFailures: number;
  /** Última versão aceita de cada documento (a do cadastro, ou a do último reaceite). */
  accepted: { terms: string; privacy: string };
  /**
   * `POST /delete-account` (item 3 das pendências jurídicas): a conta foi anonimizada. Tratada como
   * inexistente por `findByIdentifier` — libera o e-mail para recadastro e não revela, num login
   * depois, se a conta chegou a existir.
   */
  deleted: boolean;
}

interface Family {
  readonly id: string;
  readonly accountId: string;
  live: boolean;
}

interface RefreshRecord {
  readonly familyId: string;
  readonly expiresAt: number;
  rotated: boolean;
}

export function createMockIdentityApi(accountType: AccountType, options: MockIdentityOptions = {}): IdentityApi {
  const clock = options.clock ?? Date.now;
  const latencyMs = options.latencyMs ?? 0;
  const code = options.verificationCode ?? '123456';
  if (!/^[0-9]{6}$/.test(code)) throw new Error('createMockIdentityApi: verificationCode precisa ter 6 dígitos.');
  const legal: MockLegalVersions = options.legal ?? { terms: 'mock-1', privacy: 'mock-1' };
  for (const document of LEGAL_DOCUMENTS) {
    if (!LEGAL_VERSION_PATTERN.test(legal[document])) throw new Error(`createMockIdentityApi: legal.${document} não é uma versão válida.`);
  }
  const legalPublishedAt = new Date(clock()).toISOString();

  const accounts = new Map<string, MockAccount>();
  const families = new Map<string, Family>();
  const refreshTokens = new Map<string, RefreshRecord>();
  const accessTokens = new Map<string, { familyId: string; accountId: string; expiresAt: number }>();
  const loginFailures = new Map<string, { count: number; lastAt: number }>();
  // Login com Google (fatia V1): os três desafios de uso único, todos de vida curta e consumidos na 1ª tentativa
  // (dar certo ou errado), como `consume_google_challenge` no servidor real.
  const googleNonces = new Map<string, { expiresAt: number }>();
  const googleSignupTickets = new Map<string, { sub: string; email: string; expiresAt: number }>();
  const googleLinkTickets = new Map<string, { sub: string; accountId: string; expiresAt: number }>();
  let counter = 0;

  const nextId = (): number => {
    counter += 1;
    return counter;
  };

  function summary(account: MockAccount): AccountSummary {
    return { id: account.id, publicId: account.publicId, fullName: account.fullName, accountType };
  }

  function legalView(document: LegalDocumentName): LegalDocumentView {
    const version = legal[document];
    return {
      version,
      sha256: '0'.repeat(64), // fictício: o mock não tem texto
      publishedAt: legalPublishedAt,
      url: `https://textos.mock.invalid/${document}/${accountType}/${version}`,
    };
  }

  function currentLegal(): CurrentLegal {
    return { audience: accountType, terms: legalView('terms'), privacy: legalView('privacy') };
  }

  /** O que falta aceitar: os documentos cuja versão aceita não é a vigente, na ordem Termos, Política. */
  function consentOf(account: MockAccount): ConsentStatus {
    const pending = LEGAL_DOCUMENTS.filter((document) => account.accepted[document] !== legal[document]).map((document) => ({
      document,
      ...legalView(document),
    }));
    return { upToDate: pending.length === 0, pending };
  }

  const outdated = (): Outcome<never> =>
    reject(409, 'consent_outdated', 'Os Termos ou a Política mudaram. Leia a versão atual e aceite de novo.', { current: currentLegal() });

  /** Conta excluída (`deleted`) nunca é encontrada — é assim que o e-mail fica livre para recadastro. */
  function findByIdentifier(identifier: string): MockAccount | undefined {
    const trimmed = identifier.trim();
    const wanted = trimmed.includes('@') ? trimmed.toLowerCase() : trimmed.toUpperCase();
    for (const account of accounts.values()) {
      if (account.deleted) continue;
      if (trimmed.includes('@') ? account.email === wanted : account.publicId === wanted) return account;
    }
    return undefined;
  }

  function newCode(): CodeState {
    return { code, attemptsLeft: CODE_ATTEMPTS };
  }

  /** Data de hoje no fuso de Natal, como [ano, mês, dia]. */
  function natalToday(): [number, number, number] {
    const shifted = new Date(clock() + NATAL_UTC_OFFSET_MS);
    return [shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate()];
  }

  function checkBirthDate(raw: string): Outcome<null> {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    const invalid = () => reject(400, 'invalid_birth_date', 'Data de nascimento inválida. Use o formato AAAA-MM-DD.');
    if (!match) return invalid();
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])] as [number, number, number];
    const asDate = new Date(Date.UTC(year, month - 1, day));
    const real = asDate.getUTCFullYear() === year && asDate.getUTCMonth() === month - 1 && asDate.getUTCDate() === day;
    if (!real || year < 1900) return invalid();
    const [ty, tm, td] = natalToday();
    const today = Date.UTC(ty, tm - 1, td);
    if (asDate.getTime() > today) return invalid();
    // 18 anos completos: quem nasceu em 29/02 completa em 01/03 nos anos não bissextos (Date.UTC já rola o dia).
    if (Date.UTC(year + 18, month - 1, day) > today) {
      return reject(403, 'underage', 'É preciso ter 18 anos ou mais para criar uma conta.');
    }
    return accept(null);
  }

  /** Confere o código de 6 dígitos (verificação ou redefinição). Gasta uma tentativa por erro. */
  function checkCode(
    state: CodeState | null,
    given: string,
    rules: { readonly passwordOk?: boolean; readonly message?: string; readonly onWrong?: () => void } = {},
  ): Outcome<null> {
    if (!state) return reject(400, 'code_expired', 'Código expirado ou inexistente. Peça um novo código.');
    if (state.attemptsLeft <= 0) return reject(429, 'code_locked', 'Muitas tentativas com este código. Peça um novo código.');
    if (given === state.code && (rules.passwordOk ?? true)) return accept(null);
    state.attemptsLeft -= 1;
    rules.onWrong?.();
    return reject(400, 'invalid_code', rules.message ?? 'Código incorreto.', { attemptsLeft: state.attemptsLeft });
  }

  function loginWait(key: string): number {
    const record = loginFailures.get(key);
    if (!record) return 0;
    const delay = Math.min(2 ** (record.count - 1), MAX_LOGIN_DELAY_SECONDS);
    return Math.max(0, Math.ceil((record.lastAt + delay * 1000 - clock()) / 1000));
  }

  function issueTokens(familyId: string, accountId: string): SessionTokens {
    const now = clock();
    const n = String(nextId()).padStart(6, '0');
    const accessToken = `mock-access-token-${n}`;
    const refreshToken = `mock-refresh-token-${n}`;
    accessTokens.set(accessToken, { familyId, accountId, expiresAt: now + ACCESS_TTL_MS });
    refreshTokens.set(refreshToken, { familyId, expiresAt: now + REFRESH_TTL_MS, rotated: false });
    return {
      accessToken,
      accessTokenExpiresAt: new Date(now + ACCESS_TTL_MS).toISOString(),
      refreshToken,
      refreshTokenExpiresAt: new Date(now + REFRESH_TTL_MS).toISOString(),
    };
  }

  function revokeAccount(accountId: string): number {
    let revoked = 0;
    for (const family of families.values()) {
      if (family.accountId === accountId && family.live) {
        family.live = false;
        revoked += 1;
      }
    }
    return revoked;
  }

  function authenticate(accessToken: string): Outcome<MockAccount> {
    const record = accessTokens.get(accessToken);
    const family = record ? families.get(record.familyId) : undefined;
    const account = record ? accounts.get(record.accountId) : undefined;
    if (!record || !family?.live || !account || record.expiresAt <= clock()) {
      return reject(401, 'unauthorized', 'Sessão inválida ou expirada.');
    }
    return accept(account);
  }

  const invalidRefresh = () => reject(401, 'invalid_refresh_token', 'Sessão expirada. Faça login novamente.');

  // ---- operações (síncronas; o invólucro abaixo põe latência e converte para Result) ----

  function register(raw: Record<string, unknown>): Outcome<RegisterOutput> {
    const { fullName, email, password, phone, birthDate, termsAccepted, privacyAccepted, termsVersion, privacyVersion } = raw;
    if (!isString(fullName) || fullName.trim().length < 1 || fullName.trim().length > 120) return INVALID_BODY();
    if (!isString(email) || !EMAIL_PATTERN.test(email.trim()) || email.trim().length > 254) {
      return reject(400, 'invalid_email', 'E-mail inválido.');
    }
    if (!isString(password) || password.length < 8 || utf8ByteLength(password) > 72) {
      return reject(400, 'invalid_password', 'A senha deve ter de 8 a 72 caracteres.');
    }
    if (phone !== undefined && !isString(phone)) return INVALID_BODY();
    if (!isString(birthDate) || birthDate.length > 10) {
      return reject(400, 'invalid_birth_date', 'Informe a data de nascimento no formato AAAA-MM-DD.');
    }
    if (termsAccepted !== true || privacyAccepted !== true) {
      return reject(400, 'consent_required', 'É preciso aceitar os Termos de Uso e a Política de Privacidade.');
    }
    // As versões que a tela EXIBIU: ausentes ou malformadas = o app não disse o que mostrou (como a API).
    if (!isString(termsVersion) || !isString(privacyVersion) || !LEGAL_VERSION_PATTERN.test(termsVersion) || !LEGAL_VERSION_PATTERN.test(privacyVersion)) {
      return reject(400, 'consent_required', 'É preciso aceitar os Termos de Uso e a Política de Privacidade.');
    }
    const age = checkBirthDate(birthDate);
    if (!age.ok) return age;
    const hasPhone = isString(phone) && phone.trim() !== '';
    const normalizedPhone = hasPhone ? normalizeBrazilianPhoneForMock(phone) : null;
    if (hasPhone && !normalizedPhone) return reject(400, 'invalid_phone', 'Telefone inválido.');
    // Versão que não é a vigente: nada é criado e a resposta traz o que mostrar de novo (antes de qualquer limite).
    if (termsVersion !== legal.terms || privacyVersion !== legal.privacy) return outdated();

    const normalizedEmail = email.trim().toLowerCase();
    const existing = findByIdentifier(normalizedEmail);
    if (existing?.verified) return reject(409, 'email_taken', 'Este e-mail já está cadastrado.');
    if (existing) accounts.delete(existing.id); // conta pendente é SUBSTITUÍDA (ids novos), nunca editada

    const id = nextId();
    const account: MockAccount = {
      id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
      publicId: `VB${String(100000 + id)}`,
      fullName: fullName.trim(),
      email: normalizedEmail,
      phone: normalizedPhone,
      birthDate,
      password,
      googleSub: null,
      verified: false,
      verification: newCode(),
      reset: null,
      resetFailures: 0,
      accepted: { terms: termsVersion, privacy: privacyVersion },
      deleted: false,
    };
    accounts.set(account.id, account);
    return accept({
      account: summary(account),
      verification: { required: true, emailSent: true, resendAfterSeconds: 60 },
    });
  }

  function verifyEmail(raw: Record<string, unknown>): Outcome<{ readonly verified: true }> {
    const { identifier, code: given, password } = raw;
    if (!isString(identifier) || identifier.trim() === '' || identifier.length > 254) return INVALID_BODY();
    if (!isString(given) || !/^[0-9]{6}$/.test(given.trim())) return INVALID_BODY();
    if (!isString(password) || password.length < 1 || password.length > 256) return INVALID_BODY();
    const account = findByIdentifier(identifier);
    if (!account || account.verified) return reject(400, 'code_expired', 'Código expirado ou inexistente. Peça um novo código.');
    // Código OU senha errados: mesma resposta e a mesma contagem de tentativas.
    const checked = checkCode(account.verification, given.trim(), {
      passwordOk: password === account.password,
      message: 'Código ou senha incorretos.',
    });
    if (!checked.ok) return checked;
    account.verified = true;
    account.verification = null;
    return accept({ verified: true });
  }

  function resendVerification(raw: Record<string, unknown>): Outcome<ResendOutput> {
    const { identifier } = raw;
    if (!isString(identifier) || identifier.trim() === '' || identifier.length > 254) return INVALID_BODY();
    const account = findByIdentifier(identifier);
    if (account && !account.verified) account.verification = newCode();
    return accept({ resendAfterSeconds: 60 }); // igual exista a conta ou não
  }

  function forgotPassword(raw: Record<string, unknown>): Outcome<ResendOutput> {
    const { email } = raw;
    if (!isString(email) || !EMAIL_PATTERN.test(email.trim())) return INVALID_BODY();
    const account = findByIdentifier(email.trim());
    if (account?.verified && account.resetFailures < RESET_FAILURE_CEILING) account.reset = newCode();
    return accept({ resendAfterSeconds: 60 });
  }

  function resetPassword(raw: Record<string, unknown>): Outcome<{ readonly passwordChanged: true; readonly sessionsRevoked: true }> {
    const { email, code: given, newPassword } = raw;
    if (!isString(newPassword) || newPassword.length < 8 || utf8ByteLength(newPassword) > 72) {
      return reject(400, 'invalid_password', 'A senha deve ter de 8 a 72 caracteres.');
    }
    if (!isString(email) || !EMAIL_PATTERN.test(email.trim())) return INVALID_BODY();
    if (!isString(given) || !/^[0-9]{6}$/.test(given.trim())) return INVALID_BODY();
    const account = findByIdentifier(email.trim());
    if (!account?.verified) return reject(400, 'code_expired', 'Código expirado ou inexistente. Peça um novo código.');
    if (account.resetFailures >= RESET_FAILURE_CEILING) {
      return reject(429, 'reset_locked', 'Muitas tentativas de redefinição para esta conta. Tente novamente mais tarde ou fale com o suporte.', {
        retryAfterSeconds: RESET_LOCK_SECONDS,
      });
    }
    const checked = checkCode(account.reset, given.trim(), { onWrong: () => (account.resetFailures += 1) });
    if (!checked.ok) return checked;
    account.password = newPassword;
    account.reset = null;
    account.resetFailures = 0;
    revokeAccount(account.id);
    return accept({ passwordChanged: true, sessionsRevoked: true });
  }

  function login(raw: Record<string, unknown>): Outcome<AuthenticatedSession> {
    const { identifier, password, device } = raw;
    if (!isString(identifier) || identifier.trim() === '' || identifier.length > 254) return INVALID_BODY();
    if (!isString(password) || password.length < 1 || password.length > 256) return INVALID_BODY();
    if (device !== undefined) {
      const d = device as Record<string, unknown> | null;
      const platformOk = d !== null && typeof d === 'object' && ['android', 'ios', 'web'].includes(String(d['platform']));
      const idOk = d !== null && typeof d === 'object' && isString(d['installationId']) && d['installationId'].length >= 8 && d['installationId'].length <= 128;
      if (!platformOk || !idOk) return INVALID_BODY();
    }

    const key = identifier.trim().toLowerCase();
    const wait = loginWait(key);
    if (wait > 0) {
      return reject(429, 'too_many_attempts', 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.', { retryAfterSeconds: wait });
    }
    const account = findByIdentifier(identifier);
    if (!account || account.password !== password) {
      const previous = loginFailures.get(key);
      loginFailures.set(key, { count: (previous?.count ?? 0) + 1, lastAt: clock() });
      return reject(401, 'invalid_credentials', 'E-mail/ID ou senha incorretos.');
    }
    if (!account.verified) return reject(403, 'email_not_verified', 'Confirme seu e-mail para entrar.');

    loginFailures.delete(key);
    const family: Family = { id: `family-${nextId()}`, accountId: account.id, live: true };
    families.set(family.id, family);
    return accept({ ...issueTokens(family.id, account.id), account: summary(account) });
  }

  // ---- login com Google (fatia V1) ----

  interface MockGoogleToken {
    readonly sub: string;
    readonly email: string;
    readonly emailVerified: boolean;
    readonly name: string | undefined;
    /** Epoch SEGUNDOS. Omitido no JSON = "agora" (ver o comentário do topo do arquivo). */
    readonly issuedAt: number;
    /** Claim `nonce` do JSON fake — o chamador confere contra o `nonce` do parâmetro ANTES de consumir o desafio. */
    readonly nonce: string | null;
  }

  /** `idToken` do mock é um JSON cru (nunca um JWT de verdade) — ver o comentário do topo do arquivo. */
  function parseMockGoogleIdToken(raw: unknown): MockGoogleToken | null {
    if (!isString(raw) || raw.length === 0 || raw.length > 4096) return null;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const { sub, email, emailVerified, name, issuedAt, nonce } = parsed;
      if (!isString(sub) || sub.length < 1 || sub.length > 255) return null;
      if (!isString(email) || !EMAIL_PATTERN.test(email.trim())) return null;
      if (typeof emailVerified !== 'boolean') return null;
      return {
        sub,
        email: email.trim().toLowerCase(),
        emailVerified,
        name: isString(name) ? name : undefined,
        issuedAt: typeof issuedAt === 'number' && Number.isFinite(issuedAt) ? issuedAt : Math.floor(clock() / 1000),
        nonce: isString(nonce) ? nonce : null,
      };
    } catch {
      return null;
    }
  }

  /** Claim `nonce` do token == `nonce` do parâmetro, ANTES de consumir o desafio (revisão I-1, mesma amarração do servidor real). */
  function googleNonceClaimMatches(token: MockGoogleToken | null, bodyNonce: unknown): boolean {
    return token !== null && token.nonce !== null && isString(bodyNonce) && token.nonce === bodyNonce;
  }

  /** Uso único (dar certo ou errado): o mesmo nonce nunca é aceito duas vezes. */
  function consumeGoogleNonce(raw: unknown): boolean {
    if (!isString(raw)) return false;
    const entry = googleNonces.get(raw);
    googleNonces.delete(raw);
    return entry !== undefined && entry.expiresAt > clock();
  }

  function googleAccountByFederatedSub(sub: string): MockAccount | undefined {
    for (const account of accounts.values()) {
      if (!account.deleted && account.googleSub === sub) return account;
    }
    return undefined;
  }

  function requestGoogleNonce(): Outcome<GoogleNonce> {
    // Nesta fatia só o passageiro usa Google (§2.2/§3.7 do plano); o mock do motorista recusa igual ao servidor.
    if (accountType !== 'passenger') return reject(403, 'provider_not_enabled', 'O login com Google não está disponível para este tipo de conta.');
    const nonce = `mock-google-nonce-${nextId()}`;
    const expiresAt = clock() + GOOGLE_NONCE_TTL_MS;
    googleNonces.set(nonce, { expiresAt });
    return accept({ nonce, expiresAt: new Date(expiresAt).toISOString() });
  }

  /** `POST /v1/auth/google`: verifica o token fake, consome o nonce e decide entre os três desfechos (§2.2). */
  function continueWithGoogle(raw: Record<string, unknown>): Outcome<GoogleAuthPortResult> {
    if (accountType !== 'passenger') return reject(403, 'provider_not_enabled', 'O login com Google não está disponível para este tipo de conta.');
    const { idToken, nonce } = raw;
    const token = parseMockGoogleIdToken(idToken);
    // Claim do token == nonce do corpo, ANTES de consumir: um token com nonce trocado/ausente não gasta o desafio.
    if (!googleNonceClaimMatches(token, nonce)) return reject(401, 'invalid_google_token', 'Não foi possível confirmar sua conta Google. Tente novamente.');
    const nonceOk = consumeGoogleNonce(nonce);
    if (!token || !nonceOk) return reject(401, 'invalid_google_token', 'Não foi possível confirmar sua conta Google. Tente novamente.');
    if (!token.emailVerified) return reject(403, 'google_email_unverified', 'O e-mail da sua conta Google não está verificado.');

    const existing = googleAccountByFederatedSub(token.sub);
    if (existing) {
      const family: Family = { id: `family-${nextId()}`, accountId: existing.id, live: true };
      families.set(family.id, family);
      return accept({ status: 'signed_in', ...issueTokens(family.id, existing.id), account: summary(existing) });
    }

    const byEmail = findByIdentifier(token.email);
    if (byEmail?.verified && byEmail.password !== null) {
      const linkTicket = `mock-google-link-ticket-${nextId()}`;
      const expiresAt = clock() + GOOGLE_TICKET_TTL_MS;
      googleLinkTickets.set(linkTicket, { sub: token.sub, accountId: byEmail.id, expiresAt });
      return accept({ status: 'link_required', linkTicket, linkTicketExpiresAt: new Date(expiresAt).toISOString(), email: token.email });
    }
    // Sem conta, ou conta pendente (nunca verificada): "sem conta" para o Google, que já provou o e-mail.
    const signupTicket = `mock-google-signup-ticket-${nextId()}`;
    const expiresAt = clock() + GOOGLE_TICKET_TTL_MS;
    googleSignupTickets.set(signupTicket, { sub: token.sub, email: token.email, expiresAt });
    return accept({
      status: 'signup_required',
      signupTicket,
      signupTicketExpiresAt: new Date(expiresAt).toISOString(),
      profile: { fullName: token.name ?? '', email: token.email },
    });
  }

  /** `POST /v1/auth/google/complete`: cria a conta (sem senha, já verificada) + o vínculo, e abre a sessão. */
  function completeGoogleSignup(raw: Record<string, unknown>): Outcome<AuthenticatedSession> {
    const { signupTicket, fullName, birthDate, phone, termsAccepted, privacyAccepted, termsVersion, privacyVersion } = raw;
    if (!isString(signupTicket)) return reject(400, 'ticket_invalid', 'Ticket inválido, vencido ou já usado. Comece de novo pelo botão do Google.');
    // Só ESPIA (sem consumir): um erro CORRIGÍVEL abaixo (telefone/data/aceite) não pode queimar o ticket — a
    // consumição de verdade é lá embaixo, no sucesso (ver comentário do topo do arquivo).
    const ticket = googleSignupTickets.get(signupTicket);
    if (!ticket || ticket.expiresAt <= clock()) return reject(400, 'ticket_invalid', 'Ticket inválido, vencido ou já usado. Comece de novo pelo botão do Google.');

    if (!isString(fullName) || fullName.trim().length < 1 || fullName.trim().length > 120) return INVALID_BODY();
    if (phone !== undefined && !isString(phone)) return INVALID_BODY();
    if (!isString(birthDate) || birthDate.length > 10) return reject(400, 'invalid_birth_date', 'Informe a data de nascimento no formato AAAA-MM-DD.');
    if (termsAccepted !== true || privacyAccepted !== true) return reject(400, 'consent_required', 'É preciso aceitar os Termos de Uso e a Política de Privacidade.');
    if (!isString(termsVersion) || !isString(privacyVersion) || !LEGAL_VERSION_PATTERN.test(termsVersion) || !LEGAL_VERSION_PATTERN.test(privacyVersion)) {
      return reject(400, 'consent_required', 'É preciso aceitar os Termos de Uso e a Política de Privacidade.');
    }
    const age = checkBirthDate(birthDate);
    if (!age.ok) return age;
    const hasPhone = isString(phone) && phone.trim() !== '';
    const normalizedPhone = hasPhone ? normalizeBrazilianPhoneForMock(phone) : null;
    if (hasPhone && !normalizedPhone) return reject(400, 'invalid_phone', 'Telefone inválido.');
    if (termsVersion !== legal.terms || privacyVersion !== legal.privacy) return outdated();

    // Corrida (§2.2): alguém verificou uma conta com senha neste e-mail entre o ticket e este `complete`.
    const existing = findByIdentifier(ticket.email);
    if (existing?.verified) return reject(409, 'email_taken', 'Este e-mail já está cadastrado.');
    if (existing) accounts.delete(existing.id); // conta pendente é SUBSTITUÍDA, nunca editada (mesmo espírito do cadastro)

    googleSignupTickets.delete(signupTicket); // AGORA sim: só no sucesso (uso único de verdade).
    const id = nextId();
    const account: MockAccount = {
      id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
      publicId: `VB${String(100000 + id)}`,
      fullName: fullName.trim(),
      email: ticket.email,
      phone: normalizedPhone,
      birthDate,
      password: null,
      googleSub: ticket.sub,
      verified: true, // o Google já provou o e-mail
      verification: null,
      reset: null,
      resetFailures: 0,
      accepted: { terms: termsVersion, privacy: privacyVersion },
      deleted: false,
    };
    accounts.set(account.id, account);
    const family: Family = { id: `family-${nextId()}`, accountId: account.id, live: true };
    families.set(family.id, family);
    return accept({ ...issueTokens(family.id, account.id), account: summary(account) });
  }

  /** `POST /v1/auth/google/link`: confere a senha da conta amarrada ao ticket e, só se ela confere, vincula e abre a sessão. */
  function linkGoogleAccount(raw: Record<string, unknown>): Outcome<AuthenticatedSession> {
    const { linkTicket, password } = raw;
    if (!isString(linkTicket)) return reject(400, 'ticket_invalid', 'Ticket inválido, vencido ou já usado. Comece de novo pelo botão do Google.');
    // Só ESPIA: senha errada não pode queimar o ticket — a consumição de verdade é lá embaixo, no sucesso.
    const ticket = googleLinkTickets.get(linkTicket);
    if (!ticket || ticket.expiresAt <= clock()) return reject(400, 'ticket_invalid', 'Ticket inválido, vencido ou já usado. Comece de novo pelo botão do Google.');
    if (!isString(password) || password.length < 1 || password.length > 256) return INVALID_BODY();

    const account = accounts.get(ticket.accountId);
    if (!account || account.deleted) return reject(400, 'ticket_invalid', 'Ticket inválido, vencido ou já usado. Comece de novo pelo botão do Google.');
    if (password !== account.password) return reject(403, 'wrong_password', 'Senha incorreta.');

    googleLinkTickets.delete(linkTicket); // AGORA sim: só no sucesso (uso único de verdade).
    account.googleSub = ticket.sub;
    const family: Family = { id: `family-${nextId()}`, accountId: account.id, live: true };
    families.set(family.id, family);
    return accept({ ...issueTokens(family.id, account.id), account: summary(account) });
  }

  function refresh(raw: Record<string, unknown>): Outcome<SessionTokens> {
    const { refreshToken } = raw;
    if (!isString(refreshToken) || refreshToken.length < 20 || refreshToken.length > 200) return INVALID_REFRESH_BODY();
    const record = refreshTokens.get(refreshToken);
    const family = record ? families.get(record.familyId) : undefined;
    if (!record || !family?.live) return invalidRefresh();
    if (record.rotated) {
      family.live = false; // reuso: derruba a FAMÍLIA inteira, como a API
      return invalidRefresh();
    }
    if (record.expiresAt <= clock()) return invalidRefresh();
    record.rotated = true;
    return accept(issueTokens(family.id, family.accountId));
  }

  function logout(raw: Record<string, unknown>): Outcome<undefined> {
    const { refreshToken } = raw;
    if (!isString(refreshToken) || refreshToken.length < 20 || refreshToken.length > 200) return INVALID_BODY();
    const family = families.get(refreshTokens.get(refreshToken)?.familyId ?? '');
    if (family) family.live = false;
    return accept(undefined); // idempotente
  }

  /** `POST /consents`: tudo ou nada; a versão enviada tem de ser a vigente; idempotente (reaceitar a mesma não muda nada). */
  function acceptConsents(account: MockAccount, raw: Record<string, unknown>): Outcome<ConsentStatus> {
    const { termsVersion, privacyVersion } = raw;
    const sent: Array<[LegalDocumentName, string]> = [];
    for (const [document, value] of [['terms', termsVersion], ['privacy', privacyVersion]] as const) {
      if (value === undefined) continue;
      if (!isString(value) || !LEGAL_VERSION_PATTERN.test(value)) {
        return reject(400, 'consent_required', 'Informe a versão dos Termos e/ou da Política que foi exibida.');
      }
      sent.push([document, value]);
    }
    if (sent.length === 0) return reject(400, 'consent_required', 'Informe a versão dos Termos e/ou da Política que foi exibida.');
    if (sent.some(([document, version]) => version !== legal[document])) return outdated();
    for (const [document, version] of sent) account.accepted[document] = version;
    return accept(consentOf(account));
  }

  /**
   * `POST /delete-account`: reautentica por senha e, só se ela confere, anonimiza a conta (marca
   * `deleted`, libera o e-mail — `findByIdentifier` passa a ignorá-la) e revoga TODAS as sessões,
   * não só a usada. **O que este mock NÃO reproduz** (mesma lacuna documentada no topo do arquivo):
   * a espera progressiva própria do par conta+IP (`429 too_many_attempts`) e o `503` da pista de
   * bcrypt — aqui só o caminho de senha certa/errada.
   *
   * **`403`, não `401` (decisão do Atlas em 22/11/2026, conferência PP-12 da Nova,
   * `docs/contratos/conferencia-pp12-nova.md`):** `401` tem o MESMO `kind: 'unauthorized'` de "token
   * de acesso inválido" — `SessionManager.run()` trataria a senha errada como sessão vencida, renovaria
   * o token e repetiria a chamada sozinho (a senha errada seria conferida duas vezes). `403` sai do
   * caminho do refresh automático, igual `email_not_verified` no login.
   */
  function deleteAccount(account: MockAccount, raw: Record<string, unknown>): Outcome<DeleteAccountOutput> {
    // Caminho Google (§2.3): o `sub` do token tem de ser o do vínculo DESTA conta, emitido há < 5 min. Sem
    // espera progressiva própria aqui — mesma simplificação do caminho por senha, documentada acima.
    if (isRecord(raw['google'])) {
      const { idToken, nonce } = raw['google'] as Record<string, unknown>;
      const token = parseMockGoogleIdToken(idToken);
      // Mesma amarração de `continueWithGoogle`: claim == nonce do corpo ANTES de consumir o desafio.
      const nonceOk = googleNonceClaimMatches(token, nonce) && consumeGoogleNonce(nonce);
      const ageSeconds = token ? clock() / 1000 - token.issuedAt : Number.POSITIVE_INFINITY;
      const fresh = ageSeconds <= GOOGLE_REAUTH_MAX_AGE_SECONDS + GOOGLE_CLOCK_SKEW_TOLERANCE_SECONDS && ageSeconds >= -GOOGLE_CLOCK_SKEW_TOLERANCE_SECONDS;
      if (!token || !nonceOk || !fresh || token.sub !== account.googleSub) return reject(403, 'reauth_failed', 'Não foi possível confirmar sua conta Google.');
      account.deleted = true;
      revokeAccount(account.id);
      return accept({ accountDeleted: true });
    }
    const { password } = raw;
    if (!isString(password) || password.length < 1 || password.length > 256) return INVALID_BODY();
    // Conta sem senha (só-Google) que manda `password`: MESMA resposta (não revela que não há senha, §2.3).
    if (password !== account.password) return reject(403, 'wrong_password', 'Senha incorreta.');
    account.deleted = true;
    revokeAccount(account.id);
    return accept({ accountDeleted: true });
  }

  // ---- invólucro: latência + conversão para Result ----

  async function respond<T>(operation: () => Outcome<T>): Promise<Result<T>> {
    if (latencyMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, latencyMs));
    const outcome = operation();
    return outcome.ok ? succeed(outcome.data, 'mock') : failWith(apiErrorFromReply(outcome.reply, accountType));
  }

  const asBody = (input: unknown): Record<string, unknown> =>
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};

  return {
    legalCurrent: () => respond(() => accept(currentLegal())),
    register: (input) => respond(() => register(asBody(input))),
    verifyEmail: (input) => respond(() => verifyEmail(asBody(input))),
    resendVerification: (input) => respond(() => resendVerification(asBody(input))),
    forgotPassword: (input) => respond(() => forgotPassword(asBody(input))),
    resetPassword: (input) => respond(() => resetPassword(asBody(input))),
    login: (input, device) => respond(() => login({ ...asBody(input), device })),
    refresh: (refreshToken) => respond(() => refresh({ refreshToken })),
    logout: (refreshToken) => respond(() => logout({ refreshToken })),
    logoutAll: (accessToken) =>
      respond(() => {
        const auth = authenticate(accessToken);
        return auth.ok ? accept({ revokedSessions: revokeAccount(auth.data.id) }) : auth;
      }),
    me: (accessToken) =>
      respond((): Outcome<AccountWithConsent> => {
        const auth = authenticate(accessToken);
        return auth.ok
          ? accept({
              ...summary(auth.data),
              email: auth.data.email,
              emailVerified: auth.data.verified,
              phone: auth.data.phone,
              birthDate: auth.data.birthDate,
              signInMethods: { password: auth.data.password !== null, google: auth.data.googleSub !== null },
              consent: consentOf(auth.data),
            })
          : auth;
      }),
    acceptConsents: (accessToken, input) =>
      respond(() => {
        const auth = authenticate(accessToken);
        return auth.ok ? acceptConsents(auth.data, asBody(input)) : auth;
      }),
    deleteAccount: (accessToken, input) =>
      respond(() => {
        const auth = authenticate(accessToken);
        return auth.ok ? deleteAccount(auth.data, asBody(input)) : auth;
      }),

    googleNonce: () => respond(() => requestGoogleNonce()),
    googleAuth: (input) => respond(() => continueWithGoogle(asBody(input))),
    googleComplete: (input) => respond(() => completeGoogleSignup(asBody(input))),
    googleLink: (input) => respond(() => linkGoogleAccount(asBody(input))),
  };
}
