/**
 * O app instalado e o servidor nunca mudam no mesmo instante. `signInMethods` nasceu com o login com Google: contra um
 * servidor anterior, o `/me` sem o campo tem de continuar valendo — exigi-lo deixava o app sem o nome da pessoa.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createIdentityHttpAdapter } from '../src/identity/http-adapter';
import { ACCOUNT, CONSENT_UP_TO_DATE, FakeIdentityServer, ME_CONTACT } from './helpers/fake-identity-server';

const server = new FakeIdentityServer();
before(() => server.start());
after(() => server.stop());

const me = (extra: Record<string, unknown>) => {
  server.script('GET /v1/auth/me', { status: 200, body: { ok: true, data: { ...ACCOUNT, ...ME_CONTACT, consent: CONSENT_UP_TO_DATE, ...extra } } });
  return createIdentityHttpAdapter({ baseUrl: server.url, accountType: 'passenger', appVersion: '1.0.0', allowInsecureHttp: true }).me('x');
};

test('servidor sem signInMethods: a conta continua chegando, e entra só por senha', async () => {
  const result = await me({});
  assert.ok(result.ok);
  assert.equal(result.data.fullName, ACCOUNT.fullName);
  assert.deepEqual(result.data.signInMethods, { password: true, google: false });
});

test('signInMethods presente vale como veio; malformado continua sendo resposta inválida', async () => {
  const google = await me({ signInMethods: { password: false, google: true } });
  assert.ok(google.ok && google.data.signInMethods.google && !google.data.signInMethods.password);
  for (const bad of [null, {}, { password: 'true', google: false }]) assert.equal((await me({ signInMethods: bad })).ok, false);
});
