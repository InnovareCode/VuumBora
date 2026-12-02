import { uuid } from 'expo';
import { MOCK_SAVED_PLACES } from '../data/mockPlaces';
import { MOCK_ASSIGNED_DRIVER } from '../data/mockDriverAssignment';
import { passengerRide } from '../ride/passengerRideClient';
import { devSampleOrigin } from './devGeo';

/**
 * `?devResume=1` (SÓ `__DEV__`, chamado pela Home ANTES de `resumeActiveTrip`) — prova a
 * reabertura pela `current()` (M5 §9, fatia C9) sem depender de um reinício de processo de
 * verdade: cria uma corrida `driver_assigned` de verdade no MOCK do contrato
 * (`passengerRide.port`/`control`), mas NUNCA toca na `useRideRequestStore` — ela fica em
 * `draft`, exatamente como ficaria depois de o app ser reaberto (memória local perdida, servidor
 * com a corrida viva). Quem chama precisa `await` esta função ANTES de chamar `resumeActiveTrip`
 * (sequencial, não uma corrida à parte): os dois são `async` sobre o MESMO mock, e sem a ordem
 * explícita o `current()` pode rodar antes deste `request()` existir (os dois só têm `await`
 * internos — quem chegou primeiro ao próximo `await` vence a fila de microtasks, não quem foi
 * chamado primeiro).
 *
 * SÓ existe `control` em modo `mock` (M5/C9) — em `http` esta função não tem como fabricar uma
 * corrida sem o despacho real responder, então não faz nada (o `?devResume=1` simplesmente não
 * teria efeito; quem quiser provar a reabertura contra uma API local precisa de uma corrida real
 * já em andamento no servidor).
 */
export async function seedResumableTrip(): Promise<void> {
  if (passengerRide.mode !== 'mock') return;
  const destination = MOCK_SAVED_PLACES[2];
  if (!destination) return;
  const quoted = await passengerRide.port.quote({ origin: devSampleOrigin(), destination });
  if (!quoted.ok) return;
  const category = quoted.data.categories[0];
  if (!category) return;
  const requested = await passengerRide.port.request({ quoteId: category.quoteId, paymentMethodId: 'test' }, uuid.v4());
  if (!requested.ok) return;

  const tripId = requested.data.tripId;
  passengerRide.control.advance(tripId, 'searching_driver');
  passengerRide.control.advance(tripId, 'driver_assigned', MOCK_ASSIGNED_DRIVER.driverId);
  passengerRide.control.setDriverSummary(tripId, {
    driverId: MOCK_ASSIGNED_DRIVER.driverId,
    firstName: MOCK_ASSIGNED_DRIVER.name.split(' ')[0] ?? MOCK_ASSIGNED_DRIVER.name,
    plate: MOCK_ASSIGNED_DRIVER.plate,
    vehicleModel: MOCK_ASSIGNED_DRIVER.vehicleModel,
    vehicleColor: MOCK_ASSIGNED_DRIVER.vehicleColor,
    rating: MOCK_ASSIGNED_DRIVER.rating,
  });
}
