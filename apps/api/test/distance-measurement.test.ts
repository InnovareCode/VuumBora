/**
 * `measureTripDistance` (M5, correção pós-plano — trocar a cópia da Mapbox por medição NOSSA do rastro,
 * `src/trips/distance-measurement.ts`). Módulo puro: sem banco, sem `node --test` esperando Postgres.
 * O caminho COM banco (rastro real gravado em `trip_location_points`, preço inalterado) está em
 * `trip-lifecycle-routes.test.ts` (§2.1, bloco "medição NOSSA").
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { haversineMeters, MAX_ACCURACY_M, MAX_PLAUSIBLE_DISTANCE_M, MAX_SPEED_MPS, measureTripDistance, type TrackPoint } from '../src/trips/distance-measurement.js';

const T0 = new Date('2026-12-01T12:00:00.000Z');
const secondsAfter = (s: number) => new Date(T0.getTime() + s * 1000);

function point(partial: Partial<TrackPoint> & { lat: number; lng: number; atS: number }): TrackPoint {
  return { lat: partial.lat, lng: partial.lng, at: secondsAfter(partial.atS), accuracyM: partial.accuracyM ?? 10, mocked: partial.mocked ?? false };
}

describe('measureTripDistance', () => {
  test('rastro vazio: insufficient_track, distância nula', () => {
    const result = measureTripDistance([]);
    assert.equal(result.source, 'insufficient_track');
    assert.equal(result.distanceM, null);
  });

  test('rastro de 1 ponto: não dá para medir deslocamento nenhum', () => {
    const result = measureTripDistance([point({ lat: -5.811, lng: -35.2065, atS: 0 })]);
    assert.equal(result.source, 'insufficient_track');
    assert.equal(result.distanceM, null);
  });

  test('rastro bom: soma o haversine de ponto a ponto, na ordem do tempo (mesmo fora de ordem na entrada)', () => {
    const a = { lat: -5.811, lng: -35.2065 };
    const b = { lat: -5.8429, lng: -35.2113 };
    const expected = Math.round(haversineMeters(a, b));
    // ~3,5km em 300s (≈11,8 m/s, bem dentro do plausível) — entrada fora de ordem (b antes de a): o
    // módulo ordena por `at`, não confia na ordem recebida.
    const result = measureTripDistance([point({ ...b, atS: 300 }), point({ ...a, atS: 0 })]);
    assert.equal(result.source, 'measured_gps');
    assert.equal(result.distanceM, expected);
  });

  test('ponto mocked é descartado — sobrando 1 ponto usável, fica insufficient_track', () => {
    const result = measureTripDistance([
      point({ lat: -5.811, lng: -35.2065, atS: 0 }),
      point({ lat: -5.8429, lng: -35.2113, atS: 60, mocked: true }),
    ]);
    assert.equal(result.source, 'insufficient_track');
    assert.equal(result.distanceM, null);
  });

  test('ponto com accuracy_m pior que o limiar é descartado (GPS ruim demais para contar)', () => {
    const result = measureTripDistance([
      point({ lat: -5.811, lng: -35.2065, atS: 0 }),
      point({ lat: -5.8429, lng: -35.2113, atS: 60, accuracyM: MAX_ACCURACY_M + 1 }),
    ]);
    assert.equal(result.source, 'insufficient_track');
    assert.equal(result.distanceM, null);
  });

  test('accuracy_m null (sem leitura do aparelho) não é descartada por precisão', () => {
    const a = { lat: -5.811, lng: -35.2065 };
    const b = { lat: -5.8115, lng: -35.207 };
    const result = measureTripDistance([point({ ...a, atS: 0, accuracyM: null }), point({ ...b, atS: 30, accuracyM: null })]);
    assert.equal(result.source, 'measured_gps');
    assert.ok((result.distanceM ?? 0) > 0);
  });

  test('salto que implica velocidade impossível é descartado sem avançar a referência — não soma o teleporte', () => {
    const near = { lat: -5.811, lng: -35.2065 };
    // ~5,5km em 10s (≈550 m/s) — muito acima de MAX_SPEED_MPS: é erro de GPS, não deslocamento real.
    const teleport = { lat: -5.861, lng: -35.2065 };
    // ponto seguinte volta a ficar perto de `near`, a ~50m — plausível a partir de `near` (referência não avançou).
    const backNear = { lat: -5.8114, lng: -35.2065 };
    const expected = Math.round(haversineMeters(near, backNear));

    const result = measureTripDistance([
      point({ ...near, atS: 0 }),
      point({ ...teleport, atS: 10 }),
      point({ ...backNear, atS: 40 }),
    ]);
    assert.equal(result.source, 'measured_gps');
    assert.equal(result.distanceM, expected, 'o teleporte não deve entrar na soma, nem deslocar a referência usada no segmento seguinte');
  });

  test('todos os segmentos implausíveis: insufficient_track mesmo com vários pontos', () => {
    const result = measureTripDistance([
      point({ lat: -5.811, lng: -35.2065, atS: 0 }),
      point({ lat: -5.861, lng: -35.2065, atS: 1 }), // salto absurdo em 1s
    ]);
    assert.equal(result.source, 'insufficient_track');
    assert.equal(result.distanceM, null);
  });

  test('MAX_SPEED_MPS documentado dá margem acima do limite legal de rodovia (120 km/h ≈ 33,3 m/s)', () => {
    assert.ok(MAX_SPEED_MPS > 33.3);
  });

  test('soma acima de 500km (teto do CHECK da 0027): implausible_track, distância NULA — nunca um número acima do teto', () => {
    // ~1,5° de latitude por segmento (≈166km cada), 4 segmentos em sequência: cada um plausível isoladamente
    // (bem abaixo de MAX_SPEED_MPS), mas a SOMA passa de 500km. O caso do mundo real é rastro ruim que não
    // dispara o filtro de velocidade ponto a ponto — por isso o teto é na SOMA, não por segmento.
    const lat = (i: number) => -5.811 - i * 1.5;
    const points = [0, 1, 2, 3, 4].map((i) => point({ lat: lat(i), lng: -35.2065, atS: i * 20_000 }));
    let expectedSum = 0;
    for (let i = 1; i < points.length; i += 1) expectedSum += haversineMeters(points[i - 1]!, points[i]!);
    assert.ok(expectedSum > MAX_PLAUSIBLE_DISTANCE_M, `fixture do teste precisa somar mais que o teto, somou ${expectedSum}`);
    // confirma que nenhum segmento isolado seria descartado por velocidade implausível (o teste tem de
    // provar o teto da SOMA, não acidentalmente provar o filtro de velocidade de novo).
    for (let i = 1; i < points.length; i += 1) {
      const segmentM = haversineMeters(points[i - 1]!, points[i]!);
      assert.ok(segmentM / 20_000 < MAX_SPEED_MPS, `segmento ${i} não pode ser descartado por velocidade para este teste valer`);
    }

    const result = measureTripDistance(points);
    assert.equal(result.source, 'implausible_track');
    assert.equal(result.distanceM, null);
  });
});
