// `createOfferFeed`: uma leitura só para o app inteiro, e quem chega depois não perde a oferta que já espera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOfferFeed } from '../src/ride/offerFeed.ts';

const created = (offerId) => ({ type: 'offer.created', offer: { offerId } });
const revoked = (offerId) => ({ type: 'offer.revoked', offerId, reason: 'expired' });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const source = { started: 0, stopped: 0, emit: null };
  const feed = createOfferFeed((onEvent) => {
    source.started += 1;
    source.emit = onEvent;
    return () => (source.stopped += 1);
  });
  return { source, feed };
}

test('vários assinantes, uma consulta só; para quando o último sai', () => {
  const { source, feed } = setup();
  const offA = feed.subscribe(() => {});
  const offB = feed.subscribe(() => {});
  assert.equal(source.started, 1);
  offA();
  offA();
  assert.equal(source.stopped, 0);
  offB();
  assert.equal(source.stopped, 1);
  assert.equal(feed.pending(), null);
});

test('quem assina depois recebe a oferta que já espera, e o fim dela', async () => {
  const { source, feed } = setup();
  feed.subscribe(() => {});
  source.emit(created('a'));
  const seen = [];
  feed.subscribe((event) => seen.push(event.type));
  await tick();
  assert.equal(feed.pending().offerId, 'a');
  source.emit(revoked('a'));
  assert.deepEqual(seen, ['offer.created', 'offer.revoked']);
  assert.equal(feed.pending(), null);
});

test('oferta que acabou antes da entrega atrasada não é entregue', async () => {
  const { source, feed } = setup();
  feed.subscribe(() => {});
  source.emit(created('a'));
  const seen = [];
  feed.subscribe((event) => seen.push(event.type));
  source.emit(revoked('a'));
  await tick();
  assert.deepEqual(seen, ['offer.revoked']);
});
