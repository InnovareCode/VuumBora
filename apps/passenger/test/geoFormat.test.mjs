// O bairro sai da busca/pino/posição e chega na cotação (é o que o motorista vê na oferta).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentLocationPlace, placeFromConfirmedPin, placeFromSearchResult, toQuotePoint } from '../src/geo/geoFormat.ts';

const resultado = { id: 'x', label: 'Midway Mall', sublabel: 'Tirol, Natal - RN', lat: -5.81, lng: -35.2, source: 'curated', neighborhood: 'Tirol' };
const pino = (extra = {}) => ({ label: 'Rua A, 1', lat: -5.8, lng: -35.2, inServiceArea: true, ...extra });

test('busca → cotação: o bairro vai junto', () => {
  assert.equal(toQuotePoint(placeFromSearchResult(resultado)).neighborhood, 'Tirol');
});

test('pino arrastado: vale o bairro do PINO, nunca o do lugar de partida', () => {
  const partida = placeFromSearchResult(resultado);
  assert.equal(placeFromConfirmedPin(pino({ neighborhood: 'Lagoa Nova' }), partida).neighborhood, 'Lagoa Nova');
  assert.equal('neighborhood' in placeFromConfirmedPin(pino(), partida), false);
  assert.equal(placeFromConfirmedPin(pino({ label: 'Midway Mall' }), partida).neighborhood, 'Tirol');
});

test('posição atual: leva o bairro; desconhecido fica ausente (nem chave vazia)', () => {
  assert.equal(toQuotePoint(currentLocationPlace({ lat: -5.8, lng: -35.2 }, 'Rua A, 1', 10, 'Alecrim')).neighborhood, 'Alecrim');
  assert.equal('neighborhood' in toQuotePoint(currentLocationPlace({ lat: -5.8, lng: -35.2 }, 'Rua A, 1', 10)), false);
});
