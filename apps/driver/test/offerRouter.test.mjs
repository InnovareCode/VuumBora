// `createOfferRouter`: quando abrir `/oferta`. Regressão: oferta nova chegando com a anterior ainda na tela se perdia.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOfferRouter } from '../src/ride/offerRouter.ts';

const created = (offerId) => ({ type: 'offer.created', offer: { offerId } });
const revoked = (offerId) => ({ type: 'offer.revoked', offerId, reason: 'cancelled' });

function setup(path = '/') {
  const state = { opened: 0, shown: null };
  const router = createOfferRouter({ shownOfferId: () => state.shown, open: () => (state.opened += 1) });
  router.onPath(path);
  return { state, router };
}

test('oferta com o app em outra tela abre na hora, uma vez só', () => {
  const { state, router } = setup('/perfil');
  router.onEvent(created('a'));
  router.onPath('/perfil/dados');
  assert.equal(state.opened, 1);
});

test('oferta nova com a anterior ainda na tela abre assim que a tela sai', () => {
  const { state, router } = setup();
  router.onEvent(created('a'));
  state.shown = 'a';
  router.onPath('/oferta');
  router.onEvent(revoked('a'));
  router.onEvent(created('b'));
  assert.equal(state.opened, 1);
  router.onPath('/');
  assert.equal(state.opened, 2);
});

test('nova que venceu antes de a tela sair não abre; recusada não reabre; em corrida não abre', () => {
  const { state, router } = setup('/oferta');
  router.onEvent(created('b'));
  router.onEvent(revoked('b'));
  router.onPath('/');
  assert.equal(state.opened, 0);

  state.shown = 'c';
  router.onPath('/oferta');
  router.onEvent(created('c'));
  router.onPath('/');
  assert.equal(state.opened, 0);

  router.onPath('/corrida');
  router.onEvent(created('d'));
  assert.equal(state.opened, 0);
});

test('tela que fechou SEM ter mostrado a oferta abre de novo; depois de mostrada, não', () => {
  const { state, router } = setup();
  router.onEvent(created('a'));
  router.onPath('/oferta');
  router.onPath('/');
  assert.equal(state.opened, 2);
  router.onPath('/oferta');
  state.shown = 'a';
  router.onPath('/');
  assert.equal(state.opened, 2);
});
