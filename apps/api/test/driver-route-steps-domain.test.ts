/**
 * `domain/driver-route-steps.ts` (F1, navegação do motorista) e `lib/mapbox.ts#parseDirectionsWithSteps` —
 * módulos PUROS: sem banco, sem Mapbox de verdade. As fixtures aqui são MONTADAS À MÃO (nunca resposta
 * gravada da Mapbox, F4 do contrato): o exemplo clássico do algoritmo de polilinha (o mesmo das fontes
 * públicas do Google/Mapbox) e um corpo de `Directions?steps=true` inventado com 3 passos (reto, rotatória
 * com saída, chegada), cobrindo o vocabulário fechado e a reconstrução do polilinha único.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildDriverRoute, decodePolyline5, encodePolyline5, translateManeuverType } from '../src/domain/driver-route-steps.js';
import { parseDirectionsWithSteps } from '../src/lib/mapbox.js';

describe('decodePolyline5 / encodePolyline5', () => {
  test('exemplo clássico do algoritmo (Google/Mapbox): mesmos 3 pontos documentados publicamente', () => {
    const points = decodePolyline5('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    assert.equal(points.length, 3);
    assert.ok(Math.abs(points[0]!.lat - 38.5) < 1e-5 && Math.abs(points[0]!.lng - -120.2) < 1e-5);
    assert.ok(Math.abs(points[1]!.lat - 40.7) < 1e-5 && Math.abs(points[1]!.lng - -120.95) < 1e-5);
    assert.ok(Math.abs(points[2]!.lat - 43.252) < 1e-5 && Math.abs(points[2]!.lng - -126.453) < 1e-5);
  });

  test('ida e volta (encode(decode(x)) === x) com pontos de Natal', () => {
    const points = [
      { lat: -5.811, lng: -35.2065 },
      { lat: -5.8125, lng: -35.2058 },
      { lat: -5.8429, lng: -35.2113 },
    ];
    assert.equal(encodePolyline5(points), encodePolyline5(decodePolyline5(encodePolyline5(points))));
  });
});

describe('translateManeuverType: vocabulário fechado', () => {
  const cases: readonly [string, string | undefined, { type: string; modifier?: string }][] = [
    ['depart', undefined, { type: 'depart' }],
    ['arrive', 'right', { type: 'arrive', modifier: 'right' }],
    ['turn', 'left', { type: 'turn', modifier: 'left' }],
    ['turn', 'slight left', { type: 'turn', modifier: 'slight_left' }],
    ['turn', 'uturn', { type: 'uturn' }],
    ['end of road', 'right', { type: 'turn', modifier: 'right' }],
    ['fork', 'slight right', { type: 'fork', modifier: 'slight_right' }],
    ['on ramp', 'right', { type: 'merge', modifier: 'right' }],
    ['roundabout', 'straight', { type: 'roundabout', modifier: 'straight' }],
    ['rotary', undefined, { type: 'roundabout' }],
    ['new name', undefined, { type: 'continue' }],
    ['new name', 'straight', { type: 'continue' }],
    ['use lane', undefined, { type: 'continue' }],
    ['notification', undefined, { type: 'continue' }],
    ['algo-desconhecido-da-mapbox', 'right', { type: 'continue' }],
  ];
  for (const [mapboxType, mapboxModifier, expected] of cases) {
    test(`${mapboxType}${mapboxModifier ? `/${mapboxModifier}` : ''} -> ${expected.type}${expected.modifier ? `/${expected.modifier}` : ''}`, () => {
      assert.deepEqual(translateManeuverType(mapboxType, mapboxModifier), expected);
    });
  }
});

/** Mapbox Directions com `steps=true`, MONTADO À MÃO: 3 passos (reto → rotatória com saída 2 → chegada), 1 perna. */
function syntheticMapboxBody() {
  // Passo 1: 2 pontos. Passo 2: o MESMO ponto final do passo 1 (fronteira compartilhada) + 1 novo. Passo 3: idem.
  const step1Geometry = encodePolyline5([
    { lat: -5.811, lng: -35.2065 },
    { lat: -5.812, lng: -35.206 },
  ]);
  const step2Geometry = encodePolyline5([
    { lat: -5.812, lng: -35.206 },
    { lat: -5.8135, lng: -35.2055 },
  ]);
  const step3Geometry = encodePolyline5([
    { lat: -5.8135, lng: -35.2055 },
    { lat: -5.814, lng: -35.205 },
  ]);
  return {
    code: 'Ok',
    routes: [
      {
        distance: 420.4,
        duration: 95.8,
        legs: [
          {
            steps: [
              {
                distance: 180.2,
                duration: 40.1,
                geometry: step1Geometry,
                name: 'Av. Bernardo Vieira',
                maneuver: { type: 'depart', location: [-35.2065, -5.811], bearing_after: 90 },
                bannerInstructions: [{ primary: { text: 'Siga pela Av. Bernardo Vieira' } }],
                voiceInstructions: [{ distanceAlongGeometry: 180.2, announcement: 'Siga pela Avenida Bernardo Vieira' }],
              },
              {
                distance: 150.0,
                duration: 35.0,
                geometry: step2Geometry,
                name: 'Rotatória do Tirol',
                maneuver: { type: 'roundabout', modifier: 'right', exit: 2, location: [-35.206, -5.812], bearing_after: 180 },
                bannerInstructions: [{ primary: { text: 'Na rotatória, saia na 2ª saída' }, secondary: { text: 'Rotatória do Tirol' } }],
                voiceInstructions: [
                  { distanceAlongGeometry: 150.0, announcement: 'Entre na rotatória e saia na segunda saída' },
                  { distanceAlongGeometry: 30.0, announcement: 'Saia na próxima' },
                ],
              },
              {
                distance: 90.2,
                duration: 20.7,
                geometry: step3Geometry,
                name: null,
                maneuver: { type: 'arrive', modifier: 'right', location: [-35.205, -5.814], bearing_after: 270 },
                bannerInstructions: [{ primary: { text: 'Você chegou ao destino' } }],
                voiceInstructions: [{ distanceAlongGeometry: 0, announcement: 'Você chegou ao destino, à direita' }],
              },
            ],
          },
        ],
      },
    ],
  };
}

describe('parseDirectionsWithSteps + buildDriverRoute (fim a fim, fixture à mão)', () => {
  test('3 passos: geometryRange contínuo, polilinha reconstruída, vocabulário e banner/voz em pt-BR', () => {
    const raw = parseDirectionsWithSteps(syntheticMapboxBody());
    assert.equal(raw.distanceM, 420.4);
    assert.equal(raw.steps.length, 3);

    const route = buildDriverRoute(raw, 'pickup', '2026-12-30T12:00:00.000Z');
    assert.ok(route);
    assert.equal(route!.leg, 'pickup');
    assert.equal(route!.distanceM, 420);
    assert.equal(route!.durationS, 96);
    assert.equal(route!.issuedAt, '2026-12-30T12:00:00.000Z');
    assert.equal(route!.steps.length, 3);

    // A fronteira é compartilhada (ponto final do passo N == ponto inicial do passo N+1): só 4 pontos no total, não 6.
    const decoded = decodePolyline5(route!.polyline);
    assert.equal(decoded.length, 4);
    assert.deepEqual(route!.steps[0]!.geometryRange, [0, 1]);
    assert.deepEqual(route!.steps[1]!.geometryRange, [1, 2]);
    assert.deepEqual(route!.steps[2]!.geometryRange, [2, 3]);

    assert.deepEqual(route!.steps[0]!.maneuver, { type: 'depart', location: { lat: -5.811, lng: -35.2065 }, bearingAfter: 90 });
    assert.equal(route!.steps[0]!.street, 'Av. Bernardo Vieira');
    assert.equal(route!.steps[0]!.banner.primary, 'Siga pela Av. Bernardo Vieira');
    assert.deepEqual(route!.steps[0]!.voice, [{ atDistanceM: 180, text: 'Siga pela Avenida Bernardo Vieira' }]);

    assert.deepEqual(route!.steps[1]!.maneuver, { type: 'roundabout', modifier: 'right', exit: 2, location: { lat: -5.812, lng: -35.206 }, bearingAfter: 180 });
    assert.equal(route!.steps[1]!.banner.secondary, 'Rotatória do Tirol');
    assert.equal(route!.steps[1]!.voice.length, 2);

    assert.equal(route!.steps[2]!.street, null, 'nome da via ausente vira null, não string vazia');
    assert.deepEqual(route!.steps[2]!.maneuver, { type: 'arrive', modifier: 'right', location: { lat: -5.814, lng: -35.205 }, bearingAfter: 270 });
  });

  test('resposta sem rota (`code` != "Ok") lança GeoProviderError, nunca inventa dado', () => {
    assert.throws(() => parseDirectionsWithSteps({ code: 'NoRoute', routes: [] }), /no_route/);
  });

  test('passo sem geometria ou sem maneuver: bad_response, não um objeto pela metade', () => {
    const body = syntheticMapboxBody();
    delete (body.routes[0]!.legs[0]!.steps[0] as Record<string, unknown>)['maneuver'];
    assert.throws(() => parseDirectionsWithSteps(body), /bad_response/);
  });
});
