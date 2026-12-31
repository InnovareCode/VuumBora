// Lógica de erro do login com Google (`src/identity/googleAuthErrors.ts`, fatia L1) só morava nas telas até aqui —
// cada caso abaixo é um round-trip real de servidor (`apiErrorFromReply`, a MESMA função que o adaptador http usa),
// nunca um objeto `ApiError` inventado à mão. Roda com: npm test --workspace=apps/passenger (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiErrorFromReply, NETWORK_ERROR } from '../../../packages/api-client/src/identity/errors.ts';
import {
  describeGoogleCompleteError,
  describeGoogleLinkError,
  describeGoogleReauthError,
  describeGoogleSignInError,
} from '../src/identity/googleAuthErrors.ts';

const serverError = (status, code, message = 'mensagem do servidor', extra = {}) =>
  apiErrorFromReply({ status, body: { ok: false, error: { code, message, ...extra } } });

// -------- googleNonce()/googleSignIn() --------

test('token do Google inválido (assinatura/iss/aud/exp/nonce): texto fixo, nunca a mensagem do servidor', () => {
  const view = describeGoogleSignInError(serverError(401, 'invalid_google_token', 'assinatura não bate'));
  assert.doesNotMatch(view.message, /assinatura/);
  assert.equal(view.tone, 'danger');
});

test('e-mail do Google não verificado: avisa e não trata como bloqueio de conta', () => {
  const view = describeGoogleSignInError(serverError(403, 'google_email_unverified'));
  assert.equal(view.tone, 'warning');
  assert.match(view.message, /não está verificado/);
});

test('conta bloqueada pela operação: MESMA resposta genérica do login por senha, não revela "bloqueada"', () => {
  const view = describeGoogleSignInError(serverError(401, 'invalid_credentials'));
  assert.doesNotMatch(view.message, /bloque/i);
  assert.equal(view.tone, 'danger');
});

test('provider_not_enabled (login Google fora do passageiro): mensagem própria', () => {
  const view = describeGoogleSignInError(serverError(403, 'provider_not_enabled'));
  assert.match(view.message, /não está disponível/);
});

test('google_unavailable: tom informativo, não "danger" (não é erro da pessoa)', () => {
  const view = describeGoogleSignInError(serverError(503, 'google_unavailable'));
  assert.equal(view.tone, 'info');
});

test('sem rede: mensagem de conexão, nunca o texto genérico de login', () => {
  const view = describeGoogleSignInError(NETWORK_ERROR);
  assert.match(view.message, /conexão/);
});

test('rate_limited genérico: fala em espera, nunca em "conta bloqueada"', () => {
  const view = describeGoogleSignInError(serverError(429, 'rate_limited', 'x', { retryAfterSeconds: 30 }));
  assert.equal(view.retryAfterSeconds, 30);
  assert.doesNotMatch(view.message, /bloque/i);
});

test('código desconhecido cai no texto genérico do login com Google, sem ecoar o servidor', () => {
  const view = describeGoogleSignInError(serverError(500, 'algo_novo', 'detalhe interno do servidor'));
  assert.doesNotMatch(view.message, /detalhe interno/);
});

// -------- googleCompleteSignUp() ("Falta pouco") --------

test('telefone inválido vindo do servidor: erro no campo phone, ticket não é dado como morto', () => {
  const view = describeGoogleCompleteError(serverError(400, 'invalid_phone'));
  assert.equal(view.field, 'phone');
  assert.notEqual(view.restart, true);
});

test('data de nascimento inválida: erro no campo birthDate', () => {
  const view = describeGoogleCompleteError(serverError(400, 'invalid_birth_date'));
  assert.equal(view.field, 'birthDate');
});

test('menor de idade: erro no campo birthDate (regra de borda, não é "data mal formatada")', () => {
  const view = describeGoogleCompleteError(serverError(400, 'underage'));
  assert.equal(view.field, 'birthDate');
  assert.match(view.message, /18 anos/);
});

test('aceite pendente: erro no campo consent', () => {
  const view = describeGoogleCompleteError(serverError(400, 'consent_required'));
  assert.equal(view.field, 'consent');
});

test('textos legais desatualizados: pede novo aceite, mas NÃO reinicia o fluxo do Google', () => {
  const view = describeGoogleCompleteError(serverError(409, 'consent_outdated'));
  assert.equal(view.consentOutdated, true);
  assert.notEqual(view.restart, true);
});

test('ticket vencido/usado: manda recomeçar pelo botão do Google', () => {
  const view = describeGoogleCompleteError(serverError(400, 'ticket_invalid'));
  assert.equal(view.restart, true);
});

test('corrida de email_taken no complete: também manda recomeçar (o POST /google decide o novo caminho)', () => {
  const view = describeGoogleCompleteError(serverError(409, 'email_taken'));
  assert.equal(view.restart, true);
});

// -------- googleLinkAccount() ("Você já tem conta") --------

test('senha errada ao vincular: erro no campo password, sem reiniciar o ticket', () => {
  const view = describeGoogleLinkError(serverError(403, 'wrong_password'));
  assert.equal(view.field, 'password');
  assert.notEqual(view.restart, true);
});

test('too_many_attempts ao vincular: carrega o tempo de espera do servidor', () => {
  const view = describeGoogleLinkError(serverError(429, 'too_many_attempts', 'x', { retryAfterSeconds: 45 }));
  assert.equal(view.retryAfterSeconds, 45);
});

test('ticket de vínculo vencido/usado: manda recomeçar pelo botão do Google', () => {
  const view = describeGoogleLinkError(serverError(400, 'ticket_invalid'));
  assert.equal(view.restart, true);
});

test('server_busy (pista do bcrypt) ao vincular: cai no texto genérico de indisponibilidade', () => {
  const view = describeGoogleLinkError(serverError(503, 'server_busy'));
  assert.match(view.message, /indisponível/);
});

// -------- deleteAccount({ google }) --------

test('reauth_failed: mensagem própria, não confunde com erro de rede', () => {
  assert.match(describeGoogleReauthError(serverError(403, 'reauth_failed')), /confirmar sua conta Google/);
});

test('sem rede ao reautenticar pelo Google: mensagem de conexão', () => {
  assert.match(describeGoogleReauthError(NETWORK_ERROR), /conexão/);
});

test('rate_limited ao reautenticar: fala em espera', () => {
  assert.match(describeGoogleReauthError(serverError(429, 'rate_limited')), /Muitas tentativas/);
});
