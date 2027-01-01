// Quando o passageiro é avisado sobre o motorista (`src/notifications/rideAlerts.ts`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRideAlert, rideAlertText } from '../src/notifications/rideAlerts.ts';

const run = (views) => {
  const sent = [];
  for (let i = 1; i < views.length; i += 1) {
    const kind = nextRideAlert(views[i - 1], views[i], sent.includes('near'));
    if (kind) sent.push(kind);
  }
  return sent;
};

test('corrida inteira: um aviso de cada, na ordem', () => {
  assert.deepEqual(
    run([
      { phase: 'searching_driver' },
      { phase: 'driver_assigned' },
      { phase: 'driver_en_route' },
      { phase: 'driver_en_route', pickupDistanceM: 1500 },
      { phase: 'driver_en_route', pickupDistanceM: 390 },
      { phase: 'driver_en_route', pickupDistanceM: 410 },
      { phase: 'driver_en_route', pickupDistanceM: 100 },
      { phase: 'driver_arrived', pickupDistanceM: 0 },
      { phase: 'driver_arrived', pickupDistanceM: 0 },
      { phase: 'in_progress' },
    ]),
    ['accepted', 'near', 'arrived'],
  );
});

test('motorista que aceita já de perto: "está perto" espera 1 minuto, para não cortar a voz nem calar o "chegou"', () => {
  const view = { phase: 'driver_en_route', pickupDistanceM: 90 };
  assert.equal(nextRideAlert(view, view, false, 1_500), undefined);
  assert.equal(nextRideAlert(view, view, false, 59_999), undefined);
  assert.equal(nextRideAlert(view, view, false, 60_000), 'near');
  assert.equal(nextRideAlert(view, { phase: 'driver_arrived' }, false, 1_500), 'arrived');
});

test('app reaberto no meio da corrida não repete o aceite nem a chegada', () => {
  assert.deepEqual(run([{ phase: 'draft' }, { phase: 'driver_en_route' }]), []);
  assert.deepEqual(run([{ phase: 'draft' }, { phase: 'driver_arrived' }]), []);
});

test('texto: sem previsão, nada de tempo inventado', () => {
  const driver = { name: 'Ana', plate: 'ABC1D23' };
  assert.equal(rideAlertText('accepted', driver, undefined).body, 'Ana aceitou sua corrida. Placa ABC1D23.');
  assert.equal(rideAlertText('accepted', driver, 4).body, 'Ana aceitou sua corrida. Chega em 4 min. Placa ABC1D23.');
});
