import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldForwardNavigationFix, isGpsStale } from '../src/navigation/navigationLocationPolicy.ts';

test('shouldForwardNavigationFix: antes do intervalo mínimo, descarta', () => {
  assert.equal(shouldForwardNavigationFix(1_000, 0, 5_000), false);
  assert.equal(shouldForwardNavigationFix(4_999, 0, 5_000), false);
});

test('shouldForwardNavigationFix: no intervalo exato ou depois, repassa', () => {
  assert.equal(shouldForwardNavigationFix(5_000, 0, 5_000), true);
  assert.equal(shouldForwardNavigationFix(9_000, 4_000, 5_000), true);
});

test('shouldForwardNavigationFix: `lastForwardedAtMs=0` (ninguém mandado ainda) passa com qualquer `nowMs` real (epoch grande)', () => {
  assert.equal(shouldForwardNavigationFix(Date.now(), 0, 5_000), true);
});

test('isGpsStale: sem fix nenhum (null) é sempre "sem GPS"', () => {
  assert.equal(isGpsStale(null, Date.now()), true);
});

test('isGpsStale: leitura fresca e precisa não é "sem GPS"', () => {
  const now = Date.parse('2026-12-30T10:00:05.000Z');
  assert.equal(isGpsStale({ at: '2026-12-30T10:00:00.000Z', accuracyM: 20 }, now), false);
});

test('isGpsStale: 10 s ou mais sem leitura nova é "sem GPS"', () => {
  const now = Date.parse('2026-12-30T10:00:10.000Z');
  assert.equal(isGpsStale({ at: '2026-12-30T10:00:00.000Z' }, now), true);
});

test('isGpsStale: leitura recente mas imprecisa (accuracy > 100 m) também é "sem GPS"', () => {
  const now = Date.parse('2026-12-30T10:00:01.000Z');
  assert.equal(isGpsStale({ at: '2026-12-30T10:00:00.000Z', accuracyM: 150 }, now), true);
});
