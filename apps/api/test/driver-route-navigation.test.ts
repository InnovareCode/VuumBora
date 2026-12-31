/**
 * `POST /v1/driver/trips/:id/route` (F1, `docs/plano-navegacao-no-app.md` §2) pela ROTA HTTP, contra o
 * Postgres REAL (papel restrito `vuumbora_api`) e um Mapbox de MENTIRA — `GeoProvider.directionsWithSteps`
 * trocado por uma fixture MONTADA À MÃO (nunca resposta gravada, F4 do contrato). `driver-route-steps-domain.test.ts`
 * já prova a tradução pura; aqui o foco é a matriz ator×estado, os limites e o que NUNCA pode vazar.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { encodePolyline5 } from '../src/domain/driver-route-steps.js';
import { GeoProviderError, type DrivingRouteWithSteps, type GeoProvider } from '../src/lib/mapbox.js';
import { prepararBanco } from '../src/migrate.js';
import type { GeoSetup } from '../src/routes/geo-route.js';
import { shutdown } from './helpers/harness.js';
import { insertAccount } from './helpers/legal-kit.js';
import { FakeMailbox, makeClient, randomIp, uniqueEmail } from './helpers/identity-kit.js';
import { testGeoConfig } from './helpers/mapbox-replay.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 8 });
const mailbox = new FakeMailbox();
const SIGNATURE = 'a'.repeat(64);
const ORIGIN = { lat: -5.811, lng: -35.2065 };
const DESTINATION = { lat: -5.8429, lng: -35.2113 };
/** Bem fora da caixa de Natal + folga (0,1°, `AREA_MARGIN_DEGREES`): serve para `invalid_position`. */
const FAR_AWAY = { lat: -22.9, lng: -43.2 };

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const randomPlate = () => `${letters(3)}${digits(1)}${letters(1)}${digits(2)}`;

async function makeDriverRow(driverAccountId: string): Promise<void> {
  const email = (await owner.query<{ email: string }>(`SELECT email FROM accounts WHERE id = $1`, [driverAccountId])).rows[0]!.email;
  await owner.query(`INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Teste', $1, '84999990000', 'Natal', 'RN', 'approved')`, [email]);
  await owner.query(`SELECT * FROM link_driver_application($1, $2)`, [driverAccountId, 'natal']);
}

async function newDriver(app: FastifyInstance, label: string): Promise<{ driverId: string; accessToken: string }> {
  const client = makeClient({ t: { app, logs: () => '' }, mailbox });
  const driver = await client.registerAndLogin(uniqueEmail(label), 'driver');
  await makeDriverRow(driver.account.id);
  return { driverId: driver.account.id, accessToken: driver.accessToken };
}

async function makeVehicle(driverId: string): Promise<string> {
  const vehicle = await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [driverId, randomPlate()],
  );
  return vehicle.rows[0]!.id;
}

const currentFareVersion = async (): Promise<string> => (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;

async function insertFareQuote(passengerId: string): Promise<string> {
  const versionId = await currentFareVersion();
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, 'vuumbora', $3, $4, 'Midway Mall', $5, $6, 'Natal Shopping', 4200, 600, 1500, $7, clock_timestamp() + interval '300 seconds')
     RETURNING id`,
    [passengerId, versionId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, SIGNATURE],
  );
  return res.rows[0]!.id;
}

/** Corrida nova, em `requested` (a fase em que `trips_guard`, 0027, faz ela nascer — nunca noutra). */
async function newRequestedTrip(): Promise<string> {
  const passengerId = await insertAccount(owner, 'passenger', 'nav-passageiro');
  const fareQuoteId = await insertFareQuote(passengerId);
  const trip = await owner.query<{ id: string }>(
    `INSERT INTO trips (passenger_id, category_slug, fare_quote_id, origin_label, origin_address, origin_lat, origin_lng,
                         destination_label, destination_address, destination_lat, destination_lng)
     VALUES ($1, 'vuumbora', $2, 'Midway Mall', 'Av. Bernardo Vieira, 3775', $3, $4, 'Natal Shopping', 'Av. Sen. Salgado Filho, 2234', $5, $6)
     RETURNING id`,
    [passengerId, fareQuoteId, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng],
  );
  return trip.rows[0]!.id;
}

/** Corrida nova, em `searching_driver` (a transição `requested -> searching_driver` é válida pelo grafo da 0027). */
async function newSearchingTrip(): Promise<string> {
  const tripId = await newRequestedTrip();
  await owner.query(`UPDATE trips SET status = 'searching_driver', search_started_at = now() WHERE id = $1`, [tripId]);
  return tripId;
}

/** Avança por SQL direto (despacho/C5 não está sob teste aqui — mesma técnica de `trip-lifecycle-routes.test.ts`). */
async function advanceTo(tripId: string, path: readonly string[], driverId?: string, vehicleId?: string): Promise<void> {
  for (const status of path) {
    if (status === 'driver_assigned') {
      await owner.query(`UPDATE trips SET status = 'driver_assigned', driver_id = $2, vehicle_id = $3, matched_at = now(), matched_via = 'dispatch' WHERE id = $1`, [tripId, driverId, vehicleId]);
    } else if (status === 'completed') {
      // `trips_completed_has_fields` (0027) exige os dois.
      await owner.query(`UPDATE trips SET status = 'completed', completed_at = now(), final_price_cents = 1500 WHERE id = $1`, [tripId]);
    } else if (status === 'cancelled') {
      // `trips_cancelled_has_fields` (0027) exige os dois.
      await owner.query(`UPDATE trips SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'passenger' WHERE id = $1`, [tripId]);
    } else {
      await owner.query(`UPDATE trips SET status = $2 WHERE id = $1`, [tripId, status]);
    }
  }
}

/** Passo único (reto) na fixture: 2 pontos, para que `geometryRange` e o polilinha não fiquem vazios. */
function syntheticRoute(): DrivingRouteWithSteps {
  return {
    distanceM: 300.4,
    durationS: 60.2,
    steps: [
      {
        maneuver: { type: 'depart', location: { lat: -5.82, lng: -35.207 }, bearingAfter: 90 },
        street: 'Rua de Teste',
        distanceM: 150,
        durationS: 30,
        geometry: encodePolyline5([
          { lat: -5.82, lng: -35.207 },
          { lat: -5.815, lng: -35.206 },
        ]),
        banner: { primary: 'Siga em frente' },
        voice: [{ atDistanceM: 150, text: 'Siga em frente por 150 metros' }],
      },
      {
        maneuver: { type: 'arrive', location: { lat: -5.81, lng: -35.205 }, bearingAfter: 90 },
        street: null,
        distanceM: 150,
        durationS: 30,
        geometry: encodePolyline5([
          { lat: -5.815, lng: -35.206 },
          { lat: -5.81, lng: -35.205 },
        ]),
        banner: { primary: 'Você chegou ao destino' },
        voice: [{ atDistanceM: 0, text: 'Você chegou' }],
      },
    ],
  };
}

interface BuiltApp {
  readonly app: FastifyInstance;
  logs(): string;
}

async function build(geo?: GeoSetup): Promise<BuiltApp> {
  process.env['ALLOW_UNBILLED_TRIPS'] = 'true';
  let buffer = '';
  const logStream = new Writable({ write(chunk, _enc, cb) { buffer += chunk.toString(); cb(); } });
  const app = await buildApp({ logStream, mail: mailbox, ...(geo ? { geo } : {}) });
  await app.ready();
  return { app, logs: () => buffer };
}

const opened: FastifyInstance[] = [];

async function call(app: FastifyInstance, bearer: string | undefined, url: string, body: unknown) {
  const response = await app.inject({
    method: 'POST',
    url,
    headers: { 'x-forwarded-for': randomIp(), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
    payload: body as object,
  });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : null };
}

before(async () => {
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
});

after(async () => {
  await Promise.all(opened.map((a) => a.close()));
  await shutdown();
  await owner.end();
});

describe('POST /v1/driver/trips/:id/route', () => {
  const asked: { origin: { lat: number; lng: number }; destination: { lat: number; lng: number } }[] = [];
  let failure: GeoProviderError | null = null;
  const provider: GeoProvider = {
    forward: async () => [],
    reverse: async () => ({ label: null }),
    directions: async () => {
      throw new Error('esta rota usa directionsWithSteps, não directions — não deveria cair aqui');
    },
    directionsWithSteps: async (origin, destination) => {
      asked.push({ origin, destination });
      if (failure) throw failure;
      return syntheticRoute();
    },
  };

  async function freshApp() {
    const built = await build({ config: testGeoConfig(), provider });
    opened.push(built.app);
    return built;
  }

  async function freshScenario() {
    const { app, logs } = await freshApp();
    const driver = await newDriver(app, 'nav-motorista');
    const vehicleId = await makeVehicle(driver.driverId);
    const tripId = await newSearchingTrip();
    return { app, logs, driver, vehicleId, tripId };
  }

  const route = (tripId: string) => `/v1/driver/trips/${tripId}/route`;
  const validBody = (reason: 'initial' | 'reroute' | 'resume' = 'initial') => ({ position: ORIGIN, reason });

  test('portões: sem sessão 401; conta de passageiro 403; corrida inexistente ou de outro motorista 404 (sem distinção)', async () => {
    const { app, driver, vehicleId, tripId } = await freshScenario();
    await advanceTo(tripId, ['driver_assigned', 'driver_en_route'], driver.driverId, vehicleId);

    assert.equal((await call(app, undefined, route(tripId), validBody())).status, 401);

    const passengerEmail = uniqueEmail('nav-passageiro-sessao');
    const passengerSession = await makeClient({ t: { app, logs: () => '' }, mailbox }).registerAndLogin(passengerEmail, 'passenger');
    assert.equal((await call(app, passengerSession.accessToken, route(tripId), validBody())).status, 403);

    assert.equal((await call(app, driver.accessToken, route(randomUUID()), validBody())).status, 404, 'corrida inexistente');

    const stranger = await newDriver(app, 'nav-motorista-estranho');
    const strangerReply = await call(app, stranger.accessToken, route(tripId), validBody());
    assert.equal(strangerReply.status, 404, 'motorista que não é o atribuído não pode saber nem que a corrida existe');
    assert.equal(strangerReply.body.error.code, 'not_found');
  });

  test('matriz ator×estado: pickup, null em driver_arrived, destino só em in_progress, 409 fora da janela', async () => {
    const { app, tripId, driver, vehicleId } = await freshScenario();
    const before = asked.length;

    await advanceTo(tripId, ['driver_assigned'], driver.driverId, vehicleId);
    const assigned = await call(app, driver.accessToken, route(tripId), validBody());
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    assert.equal(assigned.body.data.leg, 'pickup');
    assert.deepEqual(asked[asked.length - 1], { origin: ORIGIN, destination: ORIGIN }, 'a caminho do embarque: o alvo é a ORIGEM, nunca o destino');

    await advanceTo(tripId, ['driver_en_route']);
    assert.equal((await call(app, driver.accessToken, route(tripId), validBody())).body.data.leg, 'pickup');

    await advanceTo(tripId, ['driver_arrived']);
    const arrived = await call(app, driver.accessToken, route(tripId), validBody());
    assert.equal(arrived.status, 200);
    assert.equal(arrived.body.data, null, 'chegou: nada para guiar');

    await advanceTo(tripId, ['in_progress']);
    const inProgress = await call(app, driver.accessToken, route(tripId), validBody());
    assert.equal(inProgress.status, 200, JSON.stringify(inProgress.body));
    assert.equal(inProgress.body.data.leg, 'destination');
    assert.deepEqual(asked[asked.length - 1], { origin: ORIGIN, destination: DESTINATION }, 'na viagem: o alvo agora é o destino');

    // completed/cancelled não encadeiam (um exclui o outro no grafo da 0027), e `trips_one_active_per_driver`
    // (0027) só deixa UMA corrida não terminal por motorista por vez — então cada terminal usa um motorista
    // (e corrida) próprios, andados até `in_progress` de novo.
    for (const terminal of ['completed', 'cancelled'] as const) {
      const terminalDriver = await newDriver(app, `nav-${terminal}`);
      const terminalVehicleId = await makeVehicle(terminalDriver.driverId);
      const terminalTripId = await newSearchingTrip();
      await advanceTo(terminalTripId, ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress', terminal], terminalDriver.driverId, terminalVehicleId);
      const reply = await call(app, terminalDriver.accessToken, route(terminalTripId), validBody());
      assert.equal(reply.status, 409, terminal);
      assert.equal(reply.body.error.code, 'trip_state');
    }
    assert.equal(asked.length - before, 3, 'só 3 chamadas pagaram o Mapbox: driver_assigned, driver_en_route e in_progress — driver_arrived e os 2 estados terminais não chamam o provider');
  });

  test('requested e searching_driver (ainda sem motorista atribuído) também são 409 trip_state, não 404', async () => {
    const { app, driver, vehicleId } = await freshScenario();
    // `driver_id` nulo faz `isTripVisibleTo` recusar como corrida alheia (404) antes mesmo do estado — então, só
    // para este teste, atribui o motorista SEM avançar o status (fora do fluxo normal do despacho: o que se quer
    // provar é o 409 do ESTADO, isolado da atribuição). `driver_id`/`vehicle_id` não são imutáveis no gatilho
    // (0027) fora do grafo de transição de `status` — só precisam viajar JUNTOS (`trips_driver_vehicle_together`).
    const requestedTripId = await newRequestedTrip();
    await owner.query(`UPDATE trips SET driver_id = $2, vehicle_id = $3 WHERE id = $1`, [requestedTripId, driver.driverId, vehicleId]);
    const requested = await call(app, driver.accessToken, route(requestedTripId), validBody());
    assert.equal(requested.status, 409, JSON.stringify(requested.body));
    assert.equal(requested.body.error.code, 'trip_state');

    const searchingTripId = await newSearchingTrip();
    await owner.query(`UPDATE trips SET driver_id = $2, vehicle_id = $3 WHERE id = $1`, [searchingTripId, driver.driverId, vehicleId]);
    const searching = await call(app, driver.accessToken, route(searchingTripId), validBody());
    assert.equal(searching.status, 409, JSON.stringify(searching.body));
    assert.equal(searching.body.error.code, 'trip_state');
  });

  test('400 invalid_body (reason ausente / posição malformada) e invalid_position (fora da área, com folga)', async () => {
    const { app, tripId, driver, vehicleId } = await freshScenario();
    await advanceTo(tripId, ['driver_assigned'], driver.driverId, vehicleId);

    const noReason = await call(app, driver.accessToken, route(tripId), { position: ORIGIN });
    assert.equal(noReason.status, 400);
    assert.equal(noReason.body.error.code, 'invalid_body');

    const badLat = await call(app, driver.accessToken, route(tripId), { position: { lat: 999, lng: ORIGIN.lng }, reason: 'initial' });
    assert.equal(badLat.status, 400);
    assert.equal(badLat.body.error.code, 'invalid_body');

    const farAway = await call(app, driver.accessToken, route(tripId), { position: FAR_AWAY, reason: 'initial' });
    assert.equal(farAway.status, 400);
    assert.equal(farAway.body.error.code, 'invalid_position');
  });

  test('limite por motorista: a 7ª chamada no mesmo minuto recebe 429', async () => {
    const { app, tripId, driver, vehicleId } = await freshScenario();
    await advanceTo(tripId, ['driver_assigned'], driver.driverId, vehicleId);
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) statuses.push((await call(app, driver.accessToken, route(tripId), validBody())).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 429]);
  });

  test('no máximo 15 `reroute` por corrida+trecho — o teto NÃO é por minuto (janela do minuto avança entre lotes, o contador de reroute não)', async () => {
    let clockMs = Date.now();
    const { app } = await build({ config: testGeoConfig(), provider, now: () => clockMs });
    opened.push(app);
    const driver = await newDriver(app, 'nav-reroute');
    const vehicleId = await makeVehicle(driver.driverId);
    const tripId = await newSearchingTrip();
    await advanceTo(tripId, ['driver_assigned'], driver.driverId, vehicleId);

    const statuses: number[] = [];
    for (let batch = 0; batch < 3; batch += 1) {
      for (let i = 0; i < 6; i += 1) statuses.push((await call(app, driver.accessToken, route(tripId), validBody('reroute'))).status);
      clockMs += 61_000; // janela do minuto do motorista reseta; o contador por (corrida, trecho) não tem relógio.
    }
    assert.equal(statuses.filter((s) => s === 200).length, 15, JSON.stringify(statuses));
    assert.deepEqual(statuses.slice(15), [429, 429, 429]);
  });

  test('reserva própria do teto diário: com a fatia esgotada, 503 route_unavailable e nenhuma chamada paga', async () => {
    const base = testGeoConfig();
    const { app } = await build({ config: { ...base, dailyBudget: { ...base.dailyBudget, directions: 2 } }, provider });
    opened.push(app);
    const driver = await newDriver(app, 'nav-orcamento');
    const vehicleId = await makeVehicle(driver.driverId);
    const tripId = await newSearchingTrip();
    await advanceTo(tripId, ['driver_assigned'], driver.driverId, vehicleId);

    const before = asked.length;
    const statuses: number[] = [];
    for (let i = 0; i < 2; i += 1) statuses.push((await call(app, driver.accessToken, route(tripId), validBody())).status);
    assert.deepEqual(statuses, [200, 503]);
    assert.equal(asked.length - before, 1);
  });

  test('falha do Mapbox não vira 500; nada (posição, polilinha) vai para o log', async () => {
    const { app, logs, tripId, driver, vehicleId } = await freshScenario();
    await advanceTo(tripId, ['driver_assigned'], driver.driverId, vehicleId);

    failure = new GeoProviderError('timeout');
    const failed = await call(app, driver.accessToken, route(tripId), validBody());
    failure = null;
    assert.equal(failed.body.error.code, 'route_unavailable');

    const ok = await call(app, driver.accessToken, route(tripId), validBody());
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const polyline = ok.body.data.polyline as string;
    assert.ok(!logs().includes(String(ORIGIN.lat)) && !logs().includes(polyline), 'posição e polilinha fora do log');
  });
});
