/**
 * `verifyWithJwks` (login com Google, fatia V1): assinatura, `iss`, `aud`, `exp` — tudo com um par de chaves
 * gerado NO PRÓPRIO TESTE (`jose`), nunca a rede. Qualquer recusa tem de dar o MESMO `{ ok: false }` (§2.1): o
 * app não pode aprender qual conferência falhou.
 */
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { describe, test } from 'node:test';
import { createGoogleTestIdentity, GOOGLE_TEST_AUDIENCE } from './helpers/google-kit.js';

describe('verifyWithJwks (google-id-token-verifier)', () => {
  test('token válido: sub, email, emailVerified e issuedAt chegam ao chamador', async () => {
    const google = await createGoogleTestIdentity();
    const token = await google.signIdToken({ sub: 'sub-123', email: 'ana@gmail.com', name: 'Ana' });
    const result = await google.verifier.verify(token);
    assert.ok(result.ok);
    assert.equal(result.token.sub, 'sub-123');
    assert.equal(result.token.email, 'ana@gmail.com');
    assert.equal(result.token.emailVerified, true);
    assert.equal(result.token.name, 'Ana');
    assert.ok(Number.isFinite(result.token.issuedAt));
  });

  test('claim nonce chega ao chamador (revisão I-1: ele confere contra o nonce do corpo, não este verificador); ausente vira null', async () => {
    const google = await createGoogleTestIdentity();
    const withNonce = await google.signIdToken({ sub: 'sub-1', nonce: 'nonce-abc' });
    const result = await google.verifier.verify(withNonce);
    assert.ok(result.ok && result.token.nonce === 'nonce-abc');

    const semNonce = await google.signIdToken({ sub: 'sub-1' });
    const result2 = await google.verifier.verify(semNonce);
    assert.ok(result2.ok && result2.token.nonce === null);
  });

  test('email_verified: false chega como tal (quem decide o 403 é o chamador, não o verificador)', async () => {
    const google = await createGoogleTestIdentity();
    const token = await google.signIdToken({ sub: 'sub-1', email: 'ana@gmail.com', emailVerified: false });
    const result = await google.verifier.verify(token);
    assert.ok(result.ok && result.token.emailVerified === false);
  });

  test('aud errado (client ID de outro app) é recusado', async () => {
    const google = await createGoogleTestIdentity([GOOGLE_TEST_AUDIENCE]);
    const token = await google.signIdToken({ sub: 'sub-1', audience: 'outro-app.apps.googleusercontent.com' });
    assert.deepEqual(await google.verifier.verify(token), { ok: false });
  });

  test('iss errado (não é o Google) é recusado', async () => {
    const google = await createGoogleTestIdentity();
    const token = await google.signIdToken({ sub: 'sub-1', issuer: 'https://attacker.example.com' });
    assert.deepEqual(await google.verifier.verify(token), { ok: false });
  });

  test('expirado é recusado (mesmo passado 1 min — além da folga de relógio)', async () => {
    const google = await createGoogleTestIdentity();
    const now = Math.floor(Date.now() / 1000);
    const token = await google.signIdToken({ sub: 'sub-1', issuedAt: now - 7200, expiresInSeconds: 3600 }); // expirou há 1h
    assert.deepEqual(await google.verifier.verify(token), { ok: false });
  });

  test('exp dentro da folga de 60s ainda vale', async () => {
    const google = await createGoogleTestIdentity();
    const now = Math.floor(Date.now() / 1000);
    const token = await google.signIdToken({ sub: 'sub-1', issuedAt: now - 3630, expiresInSeconds: 3600 }); // "venceu" há 30s
    assert.ok((await google.verifier.verify(token)).ok);
  });

  test('assinado com OUTRA chave (não a que o verificador conhece) é recusado', async () => {
    const google = await createGoogleTestIdentity();
    const { privateKey: otherKey } = await generateKeyPair('RS256');
    const now = Math.floor(Date.now() / 1000);
    const forged = await new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'teste-kid-1' })
      .setSubject('sub-1')
      .setIssuer('https://accounts.google.com')
      .setAudience(GOOGLE_TEST_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign(otherKey);
    assert.deepEqual(await google.verifier.verify(forged), { ok: false });
  });

  test('sem sub é recusado (claim obrigatória)', async () => {
    const google = await createGoogleTestIdentity();
    const now = Math.floor(Date.now() / 1000);
    const noSub = await new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'teste-kid-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(GOOGLE_TEST_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign((await generateKeyPair('RS256')).privateKey);
    assert.deepEqual(await google.verifier.verify(noSub), { ok: false });
  });

  for (const [name, value] of [
    ['string vazia', ''],
    ['não é JWT', 'isto-nao-e-um-jwt'],
    ['grande demais', 'a'.repeat(5000)],
  ] as const) {
    test(`idToken ${name}: recusado sem lançar`, async () => {
      const google = await createGoogleTestIdentity();
      assert.deepEqual(await google.verifier.verify(value), { ok: false });
    });
  }

  test('"accounts.google.com" (sem esquema) também é aceito como iss', async () => {
    const google = await createGoogleTestIdentity();
    const token = await google.signIdToken({ sub: 'sub-1', issuer: 'accounts.google.com' });
    assert.ok((await google.verifier.verify(token)).ok);
  });

  test('dois audiences configurados: qualquer um dos dois vale', async () => {
    const second = 'segundo-ambiente.apps.googleusercontent.com';
    const google = await createGoogleTestIdentity([GOOGLE_TEST_AUDIENCE, second]);
    const token = await google.signIdToken({ sub: 'sub-1', audience: second });
    assert.ok((await google.verifier.verify(token)).ok);
  });
});
