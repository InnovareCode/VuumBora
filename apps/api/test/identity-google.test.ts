/**
 * Login com Google, fatia V1 (`docs/plano-login-google.md`, passageiro e motorista): as 4 rotas novas, `GET /me`
 * (`signInMethods`), `delete-account` pelo Google e `reset-password` criando senha numa conta só-Google.
 * Contrato: `docs/contrato-identidade-apps.md`, seção "Login com Google (fatia V1)".
 *
 * O ID token NUNCA é real: `helpers/google-kit.ts` gera um par de chaves RSA no próprio teste e assina com ele
 * (`verifyWithJwks`, JWKS local injetada) — nenhuma chamada à rede do Google em nenhum teste aqui.
 */
import './helpers/auth-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { drainBackgroundTasks } from '../src/lib/background-tasks.js';
import { blockAccountForTest, pool, prepareDatabase, shutdown } from './helpers/harness.js';
import { createGoogleTestIdentity, type GoogleTestIdentity } from './helpers/google-kit.js';
import { DEVICE, makeClient, PASSWORD, randomIp, startIdentityApp, uniqueEmail, type Harness } from './helpers/identity-kit.js';
import { BASELINE_VERSION, publishAll, resetToBaseline } from './helpers/legal-kit.js';

let h: Harness;
let api!: ReturnType<typeof makeClient>;
let google: GoogleTestIdentity;

before(async () => {
  await prepareDatabase();
  google = await createGoogleTestIdentity();
  h = await startIdentityApp({ google: { verifier: google.verifier } });
  api = makeClient(h);
});
after(async () => {
  await h.t.app.close();
  await shutdown();
});
beforeEach(async () => {
  await pool.query('TRUNCATE accounts CASCADE');
  await pool.query('TRUNCATE login_attempts');
  await pool.query('TRUNCATE google_auth_challenges');
  h.mailbox.sent.length = 0;
});

const call: typeof api.call = (...args) => api.call(...args);
const registerAndLogin: typeof api.registerAndLogin = (...args) => api.registerAndLogin(...args);

async function nonce(accountType: 'passenger' | 'driver' = 'passenger') {
  const response = await call('POST', '/v1/auth/google/nonce', { body: { accountType } });
  return response;
}

/** Pede nonce + assina um ID token (com o MESMO nonce no claim) e chama `/v1/auth/google`. */
async function googleAuth(input: { sub: string; email?: string; emailVerified?: boolean; name?: string; accountType?: 'passenger' | 'driver' }) {
  const issued = await nonce(input.accountType ?? 'passenger');
  const bodyNonce = issued.body.data.nonce as string;
  const idToken = await google.signIdToken({ sub: input.sub, email: input.email ?? uniqueEmail('g'), emailVerified: input.emailVerified, name: input.name, nonce: bodyNonce });
  return call('POST', '/v1/auth/google', { body: { accountType: input.accountType ?? 'passenger', idToken, nonce: bodyNonce } });
}

const accessLogEvents = (accountId: string) =>
  pool.query<{ event: string }>(`SELECT event FROM access_log WHERE account_id = $1 ORDER BY occurred_at`, [accountId]).then((r) => r.rows.map((row) => row.event));

describe('POST /v1/auth/google/nonce', () => {
  test('passageiro e motorista: 200 com nonce e validade de 5 min', async () => {
    for (const accountType of ['passenger', 'driver'] as const) {
      const ok = await nonce(accountType);
      assert.equal(ok.status, 200);
      assert.ok(typeof ok.body.data.nonce === 'string' && ok.body.data.nonce.length > 10);
      assert.ok(new Date(ok.body.data.expiresAt).getTime() > Date.now());
    }
  });
});

describe('POST /v1/auth/google: os três desfechos', () => {
  test('sub novo + e-mail nunca visto: signup_required', async () => {
    const email = uniqueEmail('novo');
    const result = await googleAuth({ sub: `sub-${randomUUID()}`, email, name: 'Fulano da Silva' });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.status, 'signup_required');
    assert.equal(result.body.data.profile.email, email);
    assert.equal(result.body.data.profile.fullName, 'Fulano da Silva');
    assert.ok(typeof result.body.data.signupTicket === 'string');
  });

  test('mesmo sub depois de completar o cadastro: signed_in direto (sem passar por signup de novo)', async () => {
    const sub = `sub-${randomUUID()}`;
    const email = uniqueEmail('repete');
    const first = await googleAuth({ sub, email });
    const complete = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: first.body.data.signupTicket, fullName: 'Ciclo Completo', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION, device: DEVICE },
    });
    assert.equal(complete.status, 201, JSON.stringify(complete.body));
    assert.equal(complete.body.data.status, 'signed_in');

    const second = await googleAuth({ sub, email });
    assert.equal(second.status, 200);
    assert.equal(second.body.data.status, 'signed_in');
    assert.equal(second.body.data.account.id, complete.body.data.account.id);
    assert.ok(typeof second.body.data.accessToken === 'string' && typeof second.body.data.refreshToken === 'string');
  });

  test('e-mail já tem conta COM SENHA verificada (nunca ligada ao Google): link_required', async () => {
    const existing = await registerAndLogin();
    const result = await googleAuth({ sub: `sub-${randomUUID()}`, email: existing.email });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.status, 'link_required');
    assert.equal(result.body.data.email, existing.email);
    assert.ok(typeof result.body.data.linkTicket === 'string');
  });

  test('e-mail de conta pendente (nunca verificada por senha): tratado como "sem conta" (signup_required)', async () => {
    const pending = await api.register();
    const result = await googleAuth({ sub: `sub-${randomUUID()}`, email: pending.email });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.status, 'signup_required');
  });

  test('token assinado com OUTRA chave: 401 invalid_google_token (mesma resposta de qualquer falha de assinatura)', async () => {
    const issued = await nonce();
    const forger = await createGoogleTestIdentity();
    const idToken = await forger.signIdToken({ sub: 'sub-forjado', email: uniqueEmail() });
    const result = await call('POST', '/v1/auth/google', { body: { accountType: 'passenger', idToken, nonce: issued.body.data.nonce } });
    assert.equal(result.status, 401);
    assert.equal(result.body.error.code, 'invalid_google_token');
  });

  test('nonce reutilizado: 401 invalid_google_token na segunda vez', async () => {
    const issued = await nonce();
    const idToken = await google.signIdToken({ sub: `sub-${randomUUID()}`, email: uniqueEmail(), nonce: issued.body.data.nonce });
    const first = await call('POST', '/v1/auth/google', { body: { accountType: 'passenger', idToken, nonce: issued.body.data.nonce } });
    assert.equal(first.status, 200);
    const replay = await call('POST', '/v1/auth/google', { body: { accountType: 'passenger', idToken, nonce: issued.body.data.nonce } });
    assert.equal(replay.status, 401);
    assert.equal(replay.body.error.code, 'invalid_google_token');
  });

  test('token SEM claim nonce: 401 invalid_google_token (não consome o nonce emitido)', async () => {
    const issued = await nonce();
    const idToken = await google.signIdToken({ sub: `sub-${randomUUID()}`, email: uniqueEmail() }); // sem nonce
    const result = await call('POST', '/v1/auth/google', { body: { accountType: 'passenger', idToken, nonce: issued.body.data.nonce } });
    assert.equal(result.status, 401);
    assert.equal(result.body.error.code, 'invalid_google_token');
    // o nonce não foi gasto: um token CORRETO (com o claim certo) ainda funciona com o mesmo nonce.
    const idTokenOk = await google.signIdToken({ sub: `sub-${randomUUID()}`, email: uniqueEmail(), nonce: issued.body.data.nonce });
    const retry = await call('POST', '/v1/auth/google', { body: { accountType: 'passenger', idToken: idTokenOk, nonce: issued.body.data.nonce } });
    assert.equal(retry.status, 200);
  });

  test('token com claim nonce A, corpo com nonce B (outro desafio VÁLIDO): 401 invalid_google_token nas duas rotas', async () => {
    const issuedA = await nonce();
    const issuedB = await nonce();
    const idToken = await google.signIdToken({ sub: `sub-${randomUUID()}`, email: uniqueEmail(), nonce: issuedA.body.data.nonce });
    const result = await call('POST', '/v1/auth/google', { body: { accountType: 'passenger', idToken, nonce: issuedB.body.data.nonce } });
    assert.equal(result.status, 401);
    assert.equal(result.body.error.code, 'invalid_google_token');

    // Mesmo descasamento no reauth do delete-account.
    const sub = `sub-${randomUUID()}`;
    const signup = await googleAuth({ sub });
    const complete = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: signup.body.data.signupTicket, fullName: 'Reauth Nonce', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    const session = complete.body.data as { account: { id: string }; accessToken: string };
    const reauthA = await nonce();
    const reauthB = await nonce();
    const reauthIdToken = await google.signIdToken({ sub, nonce: reauthA.body.data.nonce });
    const reauth = await call('POST', '/v1/auth/delete-account', { bearer: session.accessToken, body: { google: { idToken: reauthIdToken, nonce: reauthB.body.data.nonce } } });
    assert.equal(reauth.status, 403);
    assert.equal(reauth.body.error.code, 'reauth_failed');
  });

  test('nonce de um tipo de conta não vale no outro, nos dois sentidos: 401 invalid_google_token', async () => {
    for (const [asked, sent] of [['passenger', 'driver'], ['driver', 'passenger']] as const) {
      const issued = await nonce(asked);
      // O claim `nonce` bate com o corpo de propósito: o que recusa aqui é só o tipo amarrado ao desafio.
      const idToken = await google.signIdToken({ sub: `sub-${randomUUID()}`, email: uniqueEmail(), nonce: issued.body.data.nonce });
      const result = await call('POST', '/v1/auth/google', { body: { accountType: sent, idToken, nonce: issued.body.data.nonce } });
      assert.equal(result.status, 401);
      assert.equal(result.body.error.code, 'invalid_google_token');
    }
  });

  test('e-mail não verificado no Google: 403 google_email_unverified (gasta o nonce mesmo assim)', async () => {
    const result = await googleAuth({ sub: `sub-${randomUUID()}`, emailVerified: false });
    assert.equal(result.status, 403);
    assert.equal(result.body.error.code, 'google_email_unverified');
  });

  test('conta com vínculo já existente mas BLOQUEADA: 401 invalid_credentials (mesma resposta do login por senha)', async () => {
    const sub = `sub-${randomUUID()}`;
    const email = uniqueEmail('bloq');
    const first = await googleAuth({ sub, email });
    const complete = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: first.body.data.signupTicket, fullName: 'Vai Ser Bloqueado', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    await blockAccountForTest(complete.body.data.account.id);
    const blocked = await googleAuth({ sub, email });
    assert.equal(blocked.status, 401);
    assert.equal(blocked.body.error.code, 'invalid_credentials');
  });

  test('motorista: cria a conta pelo Google e entra direto depois; o mesmo Google no passageiro é OUTRA conta', async () => {
    const sub = `sub-${randomUUID()}`;
    const email = uniqueEmail('motorista');
    const first = await googleAuth({ sub, email, accountType: 'driver' });
    assert.equal(first.body.data.status, 'signup_required');
    const complete = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: first.body.data.signupTicket, fullName: 'Motorista Google', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(complete.status, 201, JSON.stringify(complete.body));
    assert.equal(complete.body.data.account.accountType, 'driver');

    const again = await googleAuth({ sub, email, accountType: 'driver' });
    assert.equal(again.body.data.status, 'signed_in');
    assert.equal(again.body.data.account.id, complete.body.data.account.id);

    const passenger = await googleAuth({ sub, email });
    assert.equal(passenger.body.data.status, 'signup_required');
  });

  test('motorista com senha: o Google pede o vínculo, a senha certa abre a sessão e o Google exclui a conta', async () => {
    const existing = await registerAndLogin(uniqueEmail('motorista'), 'driver');
    const sub = `sub-${randomUUID()}`;
    const auth = await googleAuth({ sub, email: existing.email, accountType: 'driver' });
    assert.equal(auth.body.data.status, 'link_required', JSON.stringify(auth.body));
    const linked = await call('POST', '/v1/auth/google/link', { body: { linkTicket: auth.body.data.linkTicket, password: PASSWORD } });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.equal(linked.body.data.account.accountType, 'driver');

    const remove = async (type: 'passenger' | 'driver') => {
      const issued = await nonce(type);
      const idToken = await google.signIdToken({ sub, nonce: issued.body.data.nonce });
      return call('POST', '/v1/auth/delete-account', { bearer: linked.body.data.accessToken, body: { google: { idToken, nonce: issued.body.data.nonce } } });
    };
    assert.equal((await remove('passenger')).status, 403); // nonce do outro app não reautentica
    assert.equal((await remove('driver')).status, 200);
  });
});

describe('POST /v1/auth/google/complete (conta nova)', () => {
  async function signupTicketFor(email = uniqueEmail('novo')) {
    const result = await googleAuth({ sub: `sub-${randomUUID()}`, email });
    assert.equal(result.body.data.status, 'signup_required');
    return { ticket: result.body.data.signupTicket as string, email };
  }

  test('sucesso: cria a conta SEM senha, já verificada, com o vínculo, e abre sessão (201)', async () => {
    const { ticket, email } = await signupTicketFor();
    const response = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: ticket, fullName: 'Pessoa Nova', birthDate: '1995-03-10', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION, device: DEVICE },
    });
    assert.equal(response.status, 201);
    assert.equal(response.body.data.status, 'signed_in');
    const row = await pool.query(`SELECT status, email_verified_at, email FROM accounts WHERE id = $1`, [response.body.data.account.id]);
    assert.equal(row.rows[0].status, 'active');
    assert.ok(row.rows[0].email_verified_at !== null, 'o Google já provou o e-mail');
    assert.equal(row.rows[0].email, email);
    const hasPassword = await pool.query(`SELECT 1 FROM account_credentials WHERE account_id = $1`, [response.body.data.account.id]);
    assert.equal(hasPassword.rowCount, 0, 'conta só-Google não tem senha');
    // `openSession` grava `login_success` toda vez que abre sessão (login, cadastro, ou aqui); `google_signup`
    // é o evento PRÓPRIO desta rota, somado a ele — mesma timestamp de transação, ordem entre os dois não importa.
    assert.deepEqual([...(await accessLogEvents(response.body.data.account.id))].sort(), ['google_signup', 'login_success']);
  });

  test('ticket inválido/inventado: 400 ticket_invalid, nada é criado', async () => {
    const response = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: 'ticket-que-nunca-existiu-0000000000000000', fullName: 'X', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'ticket_invalid');
  });

  test('ticket de uso único: a segunda chamada com o MESMO ticket dá 400 ticket_invalid', async () => {
    const { ticket } = await signupTicketFor();
    const body = { signupTicket: ticket, fullName: 'Y', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION };
    const first = await call('POST', '/v1/auth/google/complete', { body });
    assert.equal(first.status, 201);
    const second = await call('POST', '/v1/auth/google/complete', { body });
    assert.equal(second.status, 400);
    assert.equal(second.body.error.code, 'ticket_invalid');
  });

  test('menor de 18: 403 underage; data impossível: 400 invalid_birth_date; aceite ausente: 400 consent_required', async () => {
    const underage = await signupTicketFor();
    const tooYoung = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: underage.ticket, fullName: 'Menor', birthDate: '2015-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(tooYoung.status, 403);
    assert.equal(tooYoung.body.error.code, 'underage');

    const badDate = await signupTicketFor();
    const invalidDate = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: badDate.ticket, fullName: 'X', birthDate: '31/02/2000', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(invalidDate.status, 400);
    assert.equal(invalidDate.body.error.code, 'invalid_birth_date');

    const noConsent = await signupTicketFor();
    const consent = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: noConsent.ticket, fullName: 'X', birthDate: '1990-01-01', termsAccepted: false, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(consent.status, 400);
    assert.equal(consent.body.error.code, 'consent_required');
  });

  test('telefone e data inválidos: o MESMO ticket sobrevive e completa depois de corrigidos', async () => {
    const { ticket } = await signupTicketFor();
    const badPhone = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: ticket, fullName: 'Corrige Depois', birthDate: '1990-01-01', phone: '123', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(badPhone.status, 400);
    assert.equal(badPhone.body.error.code, 'invalid_phone');

    const badDate = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: ticket, fullName: 'Corrige Depois', birthDate: '31/02/2000', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(badDate.status, 400);
    assert.equal(badDate.body.error.code, 'invalid_birth_date');

    // MESMO ticket, agora com os dados corrigidos: completa normalmente — o ticket não foi queimado pelos erros corrigíveis.
    const ok = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: ticket, fullName: 'Corrige Depois', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION, device: DEVICE },
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.data.status, 'signed_in');
  });

  test('aceite desatualizado: o MESMO ticket sobrevive e completa depois de aceitar a versão atual', async () => {
    const { ticket } = await signupTicketFor();
    try {
      await publishAll(pool, 'v2-pos-ticket', { requiresReacceptance: false }); // vira a versão ATUAL sem reabrir consentimento de ninguém
      const outdated = await call('POST', '/v1/auth/google/complete', {
        body: { signupTicket: ticket, fullName: 'Aceite Velho', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
      });
      assert.equal(outdated.status, 409);
      assert.equal(outdated.body.error.code, 'consent_outdated');

      // MESMO ticket, aceitando a versão ATUAL: completa — o ticket não foi queimado pelo aceite desatualizado.
      const ok = await call('POST', '/v1/auth/google/complete', {
        body: { signupTicket: ticket, fullName: 'Aceite Velho', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: 'v2-pos-ticket', privacyVersion: 'v2-pos-ticket', device: DEVICE },
      });
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      assert.equal(ok.body.data.status, 'signed_in');
    } finally {
      await resetToBaseline(pool); // devolve o catálogo conhecido aos testes seguintes deste arquivo
    }
  });

  test('dois /complete simultâneos com o MESMO ticket: só um vence (201), o outro 400 ticket_invalid', async () => {
    const { ticket } = await signupTicketFor();
    const body = { signupTicket: ticket, fullName: 'Corrida Complete', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION };
    const [first, second] = await Promise.all([
      call('POST', '/v1/auth/google/complete', { body }),
      call('POST', '/v1/auth/google/complete', { body }),
    ]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [201, 400]);
    const winner = first.status === 201 ? first : second;
    const loser = first.status === 201 ? second : first;
    assert.equal(winner.body.data.status, 'signed_in');
    assert.equal(loser.body.error.code, 'ticket_invalid');
    const accounts = await pool.query(`SELECT count(*)::int AS n FROM accounts WHERE id = $1`, [winner.body.data.account.id]);
    assert.equal(accounts.rows[0].n, 1, 'só UMA conta foi criada para o ticket, não duas');
  });

  test('corrida: e-mail virou conta com senha verificada entre o /google e o /complete: 409 email_taken', async () => {
    const email = uniqueEmail('corrida');
    const { ticket } = await signupTicketFor(email);
    await api.registerAndLogin(email); // alguém se cadastrou e verificou por senha enquanto isso
    const response = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: ticket, fullName: 'X', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'email_taken');
  });
});

describe('POST /v1/auth/google/link (conta com senha já existente)', () => {
  async function linkTicketFor() {
    const owner = await registerAndLogin();
    const result = await googleAuth({ sub: `sub-${randomUUID()}`, email: owner.email });
    assert.equal(result.body.data.status, 'link_required');
    return { ticket: result.body.data.linkTicket as string, owner };
  }

  test('senha certa: 200, vincula, abre sessão e avisa por e-mail; /me passa a ter os dois signInMethods', async () => {
    const { ticket, owner } = await linkTicketFor();
    const response = await call('POST', '/v1/auth/google/link', { body: { linkTicket: ticket, password: PASSWORD, device: DEVICE } });
    assert.equal(response.status, 200);
    assert.equal(response.body.data.status, 'signed_in');
    assert.equal(response.body.data.account.id, owner.account.id);
    await drainBackgroundTasks();
    assert.equal(h.mailbox.to(owner.email).at(-1)?.subject, 'O Google foi conectado à sua conta VuumBora');

    const me = await call('GET', '/v1/auth/me', { bearer: response.body.data.accessToken });
    assert.deepEqual(me.body.data.signInMethods, { password: true, google: true });
    // `registerAndLogin` já grava register + email_code_sent + email_verified + login_success (seu próprio login);
    // o `/google/link` soma OUTRO login_success (o `openSession` dele) + google_linked.
    assert.deepEqual(
      [...(await accessLogEvents(owner.account.id))].sort(),
      ['email_code_sent', 'email_verified', 'google_linked', 'login_success', 'login_success', 'register'].sort(),
    );
  });

  test('senha errada: 403 wrong_password (não revogado, não vinculado) e conta a MESMA espera progressiva do login', async () => {
    const { ticket, owner } = await linkTicketFor();
    const ip = randomIp(); // o par é (tipo + e-mail + IP): mesmo IP nas duas chamadas para provar o compartilhamento.
    const wrong = await call('POST', '/v1/auth/google/link', { body: { linkTicket: ticket, password: 'senha-errada-xyz' }, ip });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.error.code, 'wrong_password');

    // Compartilha o par com o login por senha da MESMA conta: a tentativa seguinte, do MESMO IP, já está na espera progressiva.
    const login = await call('POST', '/v1/auth/login', { body: { accountType: 'passenger', identifier: owner.email, password: PASSWORD }, ip });
    assert.equal(login.status, 429);
    assert.equal(login.body.error.code, 'too_many_attempts');
  });

  test('ticket inválido/inventado ou já usado: 400 ticket_invalid', async () => {
    const response = await call('POST', '/v1/auth/google/link', { body: { linkTicket: 'ticket-nunca-existiu-00000000000000000', password: PASSWORD } });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'ticket_invalid');

    const { ticket } = await linkTicketFor();
    const first = await call('POST', '/v1/auth/google/link', { body: { linkTicket: ticket, password: PASSWORD } });
    assert.equal(first.status, 200);
    const reused = await call('POST', '/v1/auth/google/link', { body: { linkTicket: ticket, password: PASSWORD } });
    assert.equal(reused.status, 400);
    assert.equal(reused.body.error.code, 'ticket_invalid');
  });

  test('senha errada e depois certa: o MESMO ticket sobrevive ao erro e vincula na segunda tentativa', async () => {
    const { ticket, owner } = await linkTicketFor();
    // Par (conta + IP) próprio em cada chamada: a espera progressiva (I-6) não é o que este teste prova — só que
    // o ticket sobrevive. IP diferente na 2ª chamada deixa o par limpo (mesmo raciocínio do teste de bloqueio acima).
    const wrong = await call('POST', '/v1/auth/google/link', { body: { linkTicket: ticket, password: 'senha-errada-abc' }, ip: randomIp() });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.error.code, 'wrong_password');

    // MESMO ticket, senha certa agora: vincula — o erro de senha não queimou o ticket.
    const ok = await call('POST', '/v1/auth/google/link', { body: { linkTicket: ticket, password: PASSWORD, device: DEVICE }, ip: randomIp() });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.status, 'signed_in');
    assert.equal(ok.body.data.account.id, owner.account.id);
  });

  test('dois /link simultâneos com o MESMO ticket: só um vence (200), o outro 400 ticket_invalid', async () => {
    const { ticket, owner } = await linkTicketFor();
    const body = { linkTicket: ticket, password: PASSWORD };
    const [first, second] = await Promise.all([
      call('POST', '/v1/auth/google/link', { body }),
      call('POST', '/v1/auth/google/link', { body }),
    ]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [200, 400]);
    const winner = first.status === 200 ? first : second;
    const loser = first.status === 200 ? second : first;
    assert.equal(winner.body.data.status, 'signed_in');
    assert.equal(loser.body.error.code, 'ticket_invalid');
    const identities = await pool.query(`SELECT count(*)::int AS n FROM account_federated_identities WHERE account_id = $1`, [owner.account.id]);
    assert.equal(identities.rows[0].n, 1, 'só UM vínculo foi gravado para o ticket, não dois');
  });
});

describe('GET /v1/auth/me: signInMethods', () => {
  test('conta por senha (nunca Google): { password: true, google: false }', async () => {
    const session = await registerAndLogin();
    const me = await call('GET', '/v1/auth/me', { bearer: session.accessToken });
    assert.deepEqual(me.body.data.signInMethods, { password: true, google: false });
  });

  test('conta só-Google (nunca teve senha): { password: false, google: true }', async () => {
    const result = await googleAuth({ sub: `sub-${randomUUID()}` });
    const complete = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: result.body.data.signupTicket, fullName: 'Só Google', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    const me = await call('GET', '/v1/auth/me', { bearer: complete.body.data.accessToken });
    assert.deepEqual(me.body.data.signInMethods, { password: false, google: true });
  });
});

describe('POST /v1/auth/delete-account pelo Google', () => {
  async function googleOnlyAccount() {
    const sub = `sub-${randomUUID()}`;
    const result = await googleAuth({ sub });
    const complete = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: result.body.data.signupTicket, fullName: 'Vai Excluir', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    return { sub, session: complete.body.data as { account: { id: string }; accessToken: string } };
  }

  test('token fresco do mesmo sub: 200, anonimiza e registra google_reauth + account_deleted', async () => {
    const { sub, session } = await googleOnlyAccount();
    const issued = await nonce();
    const idToken = await google.signIdToken({ sub, nonce: issued.body.data.nonce });
    const response = await call('POST', '/v1/auth/delete-account', { bearer: session.accessToken, body: { google: { idToken, nonce: issued.body.data.nonce } } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data, { accountDeleted: true });
    const events = await accessLogEvents(session.account.id);
    assert.ok(events.includes('google_reauth') && events.includes('account_deleted'), events.join(','));
  });

  test('sub do token não bate com o vínculo desta conta: 403 reauth_failed; conta continua viva', async () => {
    const { session } = await googleOnlyAccount();
    const issued = await nonce();
    const idToken = await google.signIdToken({ sub: `sub-${randomUUID()}`, nonce: issued.body.data.nonce }); // outro sub qualquer
    const response = await call('POST', '/v1/auth/delete-account', { bearer: session.accessToken, body: { google: { idToken, nonce: issued.body.data.nonce } } });
    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'reauth_failed');
    assert.equal((await call('GET', '/v1/auth/me', { bearer: session.accessToken })).status, 200);
  });

  test('token emitido há mais de 5 min: 403 reauth_failed', async () => {
    const { sub, session } = await googleOnlyAccount();
    const issued = await nonce();
    const issuedAt = Math.floor(Date.now() / 1000) - 6 * 60;
    const idToken = await google.signIdToken({ sub, issuedAt, expiresInSeconds: 3600, nonce: issued.body.data.nonce });
    const response = await call('POST', '/v1/auth/delete-account', { bearer: session.accessToken, body: { google: { idToken, nonce: issued.body.data.nonce } } });
    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'reauth_failed');
  });

  test('conta sem vínculo Google tentando reautenticar pelo Google: 403 reauth_failed (nunca 500)', async () => {
    const owner = await registerAndLogin();
    const issued = await nonce();
    const idToken = await google.signIdToken({ sub: `sub-${randomUUID()}`, nonce: issued.body.data.nonce });
    const response = await call('POST', '/v1/auth/delete-account', { bearer: owner.accessToken, body: { google: { idToken, nonce: issued.body.data.nonce } } });
    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'reauth_failed');
  });

  test('token SEM claim nonce no reauth: 403 reauth_failed (não gasta o nonce emitido)', async () => {
    const { sub, session } = await googleOnlyAccount();
    const issued = await nonce();
    const idToken = await google.signIdToken({ sub }); // sem nonce
    const response = await call('POST', '/v1/auth/delete-account', { bearer: session.accessToken, body: { google: { idToken, nonce: issued.body.data.nonce } } });
    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'reauth_failed');
    // nonce não foi gasto: o MESMO nonce ainda serve com um token correto.
    const idTokenOk = await google.signIdToken({ sub, nonce: issued.body.data.nonce });
    const retry = await call('POST', '/v1/auth/delete-account', { bearer: session.accessToken, body: { google: { idToken: idTokenOk, nonce: issued.body.data.nonce } } });
    assert.equal(retry.status, 200);
  });
});

describe('POST /v1/auth/reset-password numa conta só-Google: CRIA a senha', () => {
  test('cria a senha, avisa por e-mail diferente, e a conta passa a ter os dois signInMethods', async () => {
    const result = await googleAuth({ sub: `sub-${randomUUID()}` });
    const email = result.body.data.profile.email as string;
    const complete = await call('POST', '/v1/auth/google/complete', {
      body: { signupTicket: result.body.data.signupTicket, fullName: 'Vai Criar Senha', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION },
    });
    assert.equal(complete.status, 201);

    await call('POST', '/v1/auth/forgot-password', { body: { accountType: 'passenger', email } });
    await drainBackgroundTasks();
    const code = h.mailbox.lastCode(email);
    const newPassword = 'Senha-criada-123';
    const reset = await call('POST', '/v1/auth/reset-password', { body: { accountType: 'passenger', email, code, newPassword } });
    assert.equal(reset.status, 200);
    assert.deepEqual(reset.body.data, { passwordChanged: true, sessionsRevoked: true });
    await drainBackgroundTasks();
    assert.equal(h.mailbox.to(email).at(-1)?.subject, 'Uma senha foi criada para a sua conta VuumBora');

    const login = await call('POST', '/v1/auth/login', { body: { accountType: 'passenger', identifier: email, password: newPassword } });
    assert.equal(login.status, 200);
    const me = await call('GET', '/v1/auth/me', { bearer: login.body.data.accessToken });
    assert.deepEqual(me.body.data.signInMethods, { password: true, google: true });
  });
});

describe('sem GOOGLE_OAUTH_AUDIENCES: as 4 rotas somem, o resto do login continua de pé', () => {
  let other: Harness;
  before(async () => {
    other = await startIdentityApp({ google: { config: null } });
  });
  after(async () => {
    await other.t.app.close();
  });

  test('as 4 rotas respondem 503 google_unavailable', async () => {
    const otherApi = makeClient(other);
    for (const [path, body] of [
      ['/v1/auth/google/nonce', { accountType: 'passenger' }],
      ['/v1/auth/google', { accountType: 'passenger', idToken: 'x', nonce: 'y' }],
      ['/v1/auth/google/complete', { signupTicket: 'x', fullName: 'X', birthDate: '1990-01-01', termsAccepted: true, privacyAccepted: true, termsVersion: BASELINE_VERSION, privacyVersion: BASELINE_VERSION }],
      ['/v1/auth/google/link', { linkTicket: 'x', password: 'x' }],
    ] as const) {
      const response = await otherApi.call('POST', path, { body });
      assert.equal(response.status, 503, path);
      assert.equal(response.body.error.code, 'google_unavailable', path);
    }
  });

  test('login por senha continua funcionando normalmente neste mesmo app', async () => {
    const otherApi = makeClient(other);
    const session = await otherApi.registerAndLogin();
    assert.ok(session.accessToken);
  });
});
