import assert from 'node:assert/strict';
import test from 'node:test';
import { dailySummaryLabels, formatOnlineDuration } from '../src/components/home/dailySummary.ts';

const summary = { date: '2026-12-30', earningsCents: 4590, completedTrips: 3, rating: { average: 4.86, count: 7 }, onlineSeconds: 3600, onlineSince: '2026-12-30T12:00:00.000Z', asOf: '2026-12-30T13:00:00.000Z' };
const T = 1_000_000;

test('sem resposta do servidor: nada é inventado', () => {
  assert.deepEqual(dailySummaryLabels(null, T, true), { earningsCents: null, rides: null, rating: null, ratingLine: null, onlineTime: null });
});

test('valores do servidor; nota com vírgula e uma casa', () => {
  assert.deepEqual(dailySummaryLabels({ summary, receivedAtMs: T }, T, true), { earningsCents: 4590, rides: '3', rating: '4,9', ratingLine: '★ 4,9 · 7 avaliações', onlineTime: '1h' });
});

test('dia sem corrida mostra zero; sem nota nenhuma fica sem dado', () => {
  const vazio = { ...summary, earningsCents: 0, completedTrips: 0, rating: null, onlineSeconds: 0, onlineSince: null };
  assert.deepEqual(dailySummaryLabels({ summary: vazio, receivedAtMs: T }, T, false), { earningsCents: 0, rides: '0', rating: null, ratingLine: 'Sem avaliações ainda', onlineTime: '0 min' });
});

test('uma nota só: singular', () => {
  const uma = { ...summary, rating: { average: 5, count: 1 } };
  assert.equal(dailySummaryLabels({ summary: uma, receivedAtMs: T }, T, true).ratingLine, '★ 5,0 · 1 avaliação');
});

test('tempo online anda entre buscas só com o motorista online aqui e no servidor', () => {
  const depois = T + 5 * 60_000;
  assert.equal(dailySummaryLabels({ summary, receivedAtMs: T }, depois, true).onlineTime, '1h 5min');
  assert.equal(dailySummaryLabels({ summary, receivedAtMs: T }, depois, false).onlineTime, '1h');
  assert.equal(dailySummaryLabels({ summary: { ...summary, onlineSince: null }, receivedAtMs: T }, depois, true).onlineTime, '1h');
});

test('relógio do aparelho que volta não diminui o tempo', () => {
  assert.equal(dailySummaryLabels({ summary, receivedAtMs: T }, T - 600_000, true).onlineTime, '1h');
});

test('formato da duração', () => {
  assert.deepEqual([-5, 59, 2700, 3600, 4800].map(formatOnlineDuration), ['0 min', '0 min', '45 min', '1h', '1h 20min']);
});
