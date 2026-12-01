/**
 * H0 (`docs/plano-m5.md` §12): `ALLOW_TEST_FARES` e `ALLOW_UNBILLED_TRIPS` são impossíveis de ligar em produção — não
 * só "não deveria", mas o código força `false` quando `NODE_ENV=production` (ou ausente, mesmo padrão de `env.ts`),
 * mesmo que a variável diga `true`. Antes desta trava (achado Vulcano, 01/12/2026), `ALLOW_TEST_FARES=true` em
 * produção só gerava um aviso de log — o valor efetivo continuava `true`.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { loadHomologationFlags } from '../src/lib/homologation-flags.js';

describe('loadHomologationFlags', () => {
  test('ausente tudo: as duas flags falsas, nada forçado', () => {
    const { flags, forcedOffInProduction } = loadHomologationFlags({});
    assert.deepEqual(flags, { allowTestFares: false, allowUnbilledTrips: false });
    assert.deepEqual(forcedOffInProduction, []);
  });

  test('NODE_ENV ausente (padrão production) + as duas "true": forçadas para false, e isso fica registrado', () => {
    const { flags, forcedOffInProduction } = loadHomologationFlags({ ALLOW_TEST_FARES: 'true', ALLOW_UNBILLED_TRIPS: 'true' });
    assert.deepEqual(flags, { allowTestFares: false, allowUnbilledTrips: false });
    assert.deepEqual(forcedOffInProduction, ['ALLOW_TEST_FARES', 'ALLOW_UNBILLED_TRIPS']);
  });

  test('NODE_ENV=production explícito + as duas "true": mesmo resultado (produção nunca liga)', () => {
    const { flags, forcedOffInProduction } = loadHomologationFlags({
      NODE_ENV: 'production',
      ALLOW_TEST_FARES: 'true',
      ALLOW_UNBILLED_TRIPS: 'true',
    });
    assert.deepEqual(flags, { allowTestFares: false, allowUnbilledTrips: false });
    assert.deepEqual(forcedOffInProduction, ['ALLOW_TEST_FARES', 'ALLOW_UNBILLED_TRIPS']);
  });

  test('NODE_ENV=development + as duas "true": ligam de verdade, nada forçado', () => {
    const { flags, forcedOffInProduction } = loadHomologationFlags({
      NODE_ENV: 'development',
      ALLOW_TEST_FARES: 'true',
      ALLOW_UNBILLED_TRIPS: 'true',
    });
    assert.deepEqual(flags, { allowTestFares: true, allowUnbilledTrips: true });
    assert.deepEqual(forcedOffInProduction, []);
  });

  test('NODE_ENV=test (pilha de homologação real usaria "test" ou "development") + só uma das flags "true"', () => {
    const { flags, forcedOffInProduction } = loadHomologationFlags({ NODE_ENV: 'test', ALLOW_TEST_FARES: 'true' });
    assert.deepEqual(flags, { allowTestFares: true, allowUnbilledTrips: false });
    assert.deepEqual(forcedOffInProduction, []);
  });

  test('valor que não é exatamente "true" (maiúscula, espaço, "1") falha fechado mesmo fora de produção', () => {
    const { flags } = loadHomologationFlags({ NODE_ENV: 'development', ALLOW_TEST_FARES: 'TRUE', ALLOW_UNBILLED_TRIPS: '1' });
    assert.deepEqual(flags, { allowTestFares: false, allowUnbilledTrips: false });
  });
});
