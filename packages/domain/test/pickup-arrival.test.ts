import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAtPickup, PICKUP_SERVER_SLACK_METERS } from '../src/index';

test('chegada ao embarque: até 100 m, com desconto limitado da imprecisão do GPS', () => {
  assert.equal(isAtPickup(100, null), true);
  assert.equal(isAtPickup(101, null), false);
  assert.equal(isAtPickup(120, 20), true);
  assert.equal(isAtPickup(151, 5_000), false, 'GPS muito ruim não abre a trava');
  assert.equal(isAtPickup(101, -30), false);
});

test('o servidor nunca é mais rígido que o app', () => {
  assert.equal(isAtPickup(150, null, PICKUP_SERVER_SLACK_METERS), true);
  assert.equal(isAtPickup(201, 50, PICKUP_SERVER_SLACK_METERS), false);
});
