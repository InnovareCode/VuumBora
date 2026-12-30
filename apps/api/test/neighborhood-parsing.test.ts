/** Bairro na leitura do Mapbox e no corpo da cotação (0058). Sem I/O. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseQuoteBody } from '../src/domain/quote-input.js';
import { parseGeocodingFeatures, parseReverse } from '../src/lib/mapbox.js';

const feature = (type: string, name: string, neighborhood?: string) => ({
  properties: { feature_type: type, name, coordinates: { latitude: -5.8, longitude: -35.2 }, context: { place: { name: 'Natal' }, ...(neighborhood ? { neighborhood: { name: neighborhood } } : {}) } },
});
const body = (...features: object[]) => ({ features });

describe('Mapbox → bairro', () => {
  test('vem do contexto; partícula maiúscula do Mapbox é corrigida', () => {
    assert.equal(parseGeocodingFeatures(body(feature('address', 'Rua A, 1', 'Cidade Da Esperança')))[0]!.neighborhood, 'Cidade da Esperança');
    assert.equal(parseReverse(body(feature('address', 'Rua A, 1', 'Tirol'))).neighborhood, 'Tirol');
  });

  test('o resultado que É um bairro usa o próprio nome', () => {
    assert.equal(parseReverse(body(feature('neighborhood', 'Alecrim'))).neighborhood, 'Alecrim');
  });

  test('rua sem bairro no contexto: usa o bairro que veio como resultado à parte', () => {
    assert.deepEqual(parseReverse(body(feature('street', 'Rua A'), feature('neighborhood', 'Ribeira'), feature('place', 'Natal'))), { label: 'Rua A', neighborhood: 'Ribeira' });
  });

  test('desconhecido fica AUSENTE: nem cidade, nem rua viram bairro', () => {
    assert.deepEqual(parseReverse(body(feature('street', 'Rua A'), feature('place', 'Natal'))), { label: 'Rua A' });
    assert.ok(!('neighborhood' in parseGeocodingFeatures(body(feature('address', 'Rua A, 1')))[0]!));
  });
});

describe('corpo da cotação → bairro', () => {
  const point = { lat: -5.8, lng: -35.2, label: 'Rua A, 1' };
  const parse = (neighborhood: unknown) => parseQuoteBody({ origin: { ...point, neighborhood }, destination: point });

  test('opcional: ausente é aceito, presente é aparado', () => {
    assert.deepEqual(parseQuoteBody({ origin: point, destination: point })!.origin, point);
    assert.equal(parse(' Tirol ')!.origin.neighborhood, 'Tirol');
    assert.equal(parse('a'.repeat(80))!.origin.neighborhood!.length, 80);
  });

  test('presente e inválido é recusado (o texto vai para a tela de outra pessoa)', () => {
    for (const bad of ['', '   ', null, 7, 'a'.repeat(81), 'Tirol\u202e', 'Ti\u200brol', 'Tirol\n']) assert.equal(parse(bad), null, JSON.stringify(bad));
  });
});
