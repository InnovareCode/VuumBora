import assert from 'node:assert/strict';
import test from 'node:test';
import { passengerPushTapRoute } from '../src/notifications/pushTapRoute.ts';

const SEM_CORRIDA = ['draft', 'quoted', 'completed', 'cancelled', 'failed'];
const COM_CORRIDA = ['requested', 'searching_driver', 'driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress'];

test('sem corrida ativa: não navega', () => {
  for (const fase of SEM_CORRIDA) assert.equal(passengerPushTapRoute(fase), null, `fase "${fase}" não deveria navegar`);
});

test('com corrida ativa: vai para /corrida', () => {
  for (const fase of COM_CORRIDA) assert.equal(passengerPushTapRoute(fase), '/corrida', `fase "${fase}" deveria navegar`);
});
