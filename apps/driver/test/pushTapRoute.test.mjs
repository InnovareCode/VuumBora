import assert from 'node:assert/strict';
import test from 'node:test';
import { driverPushTapRoute } from '../src/notifications/pushTapRoute.ts';

test('sem oferta e sem corrida: não navega', () => {
  assert.equal(driverPushTapRoute({ hasCurrentOffer: false, hasActiveTrip: false }), null);
});

test('oferta pendente: vai para /oferta mesmo com corrida ativa (não devia acontecer, mas a oferta vence)', () => {
  assert.equal(driverPushTapRoute({ hasCurrentOffer: true, hasActiveTrip: true }), '/oferta');
});

test('só corrida ativa: vai para /corrida', () => {
  assert.equal(driverPushTapRoute({ hasCurrentOffer: false, hasActiveTrip: true }), '/corrida');
});
