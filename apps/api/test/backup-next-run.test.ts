import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextRunAtOf } from '../src/services/admin-backup-service.js';

test('a próxima cópia mostrada é a hora escolhida no horário de Brasília', () => {
  assert.equal(nextRunAtOf(3, new Date('2027-01-02T20:28:00Z')), '2027-01-03T06:00:00.000Z');
  assert.equal(nextRunAtOf(3, new Date('2027-01-03T05:59:59Z')), '2027-01-03T06:00:00.000Z');
  assert.equal(nextRunAtOf(3, new Date('2027-01-03T06:00:00Z')), '2027-01-04T06:00:00.000Z');
  assert.equal(nextRunAtOf(22, new Date('2027-01-02T20:28:00Z')), '2027-01-03T01:00:00.000Z');
});

test('vale para as 24 horas do dia', () => {
  const now = new Date('2027-01-02T20:28:00Z');
  for (let hour = 0; hour < 24; hour += 1) {
    const shown = new Date(nextRunAtOf(hour, now));
    const local = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'America/Fortaleza' }).format(shown)) % 24;
    assert.equal(local, hour, `${hour}h`);
    assert.ok(shown > now && shown.getTime() - now.getTime() <= 24 * 3600_000, `${hour}h`);
  }
});
