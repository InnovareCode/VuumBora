import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { createVoiceGuide, maneuverClip } from '../src/navigation/guidance/voiceGuide.ts';

const curva = { type: 'turn', modifier: 'right' };
const leitura = (distanceToManeuverM, { index = 0, maneuver = curva, offRoute = false, arrived = false } = {}) => ({
  currentStep: { index, step: {} },
  nextStep: maneuver ? { index: index + 1, step: { maneuver } } : null,
  distanceToManeuverM,
  offRoute,
  arrived,
});
/** Anda de `de` até 0 em passos de 10 m e junta tudo o que foi dito. */
const percorre = (guia, de, velocidade, opcoes) => {
  const falas = [];
  for (let d = de; d >= 0; d -= 10) {
    const fala = guia.next(leitura(d, opcoes), velocidade);
    if (fala) falas.push([d, ...fala]);
  }
  return falas;
};

test('na cidade avisa a 300 m, a 100 m e na curva, uma vez cada', () => {
  assert.deepEqual(percorre(createVoiceGuide('pickup'), 600, 8), [
    [300, 'em-300', 'vire-direita'],
    [100, 'em-100', 'vire-direita'],
    [30, 'vire-direita'],
  ]);
});

test('em via rápida avisa mais cedo e o "agora" sai mais longe', () => {
  assert.deepEqual(percorre(createVoiceGuide('destination'), 1500, 20), [
    [1500, 'siga'],
    [1000, 'em-1000', 'vire-direita'],
    [500, 'em-500', 'vire-direita'],
    [200, 'em-200', 'vire-direita'],
    [60, 'vire-direita'],
  ]);
});

test('a distância falada nunca foge mais de 30% da real', () => {
  for (let d = 31; d <= 1300; d++) {
    for (const velocidade of [5, 20]) {
      const prefixo = createVoiceGuide('pickup').next(leitura(d), velocidade)?.find((c) => c.startsWith('em-'));
      if (prefixo) assert.ok(Math.abs(Number(prefixo.slice(3)) - d) / Number(prefixo.slice(3)) <= 0.3, `${d} m virou ${prefixo}`);
    }
  }
});

test('passo novo recomeça os avisos; parado no sinal não repete', () => {
  const guia = createVoiceGuide('pickup');
  assert.deepEqual(guia.next(leitura(20), 8), ['vire-direita']);
  assert.equal(guia.next(leitura(20), 0), null);
  assert.deepEqual(guia.next(leitura(290, { index: 1, maneuver: { type: 'roundabout', exit: 3 } }), 8), ['em-300', 'rotatoria-3']);
});

test('fora da rota avisa uma vez, cala e volta a guiar na rota nova', () => {
  const guia = createVoiceGuide('pickup');
  guia.next(leitura(20), 8);
  assert.deepEqual(guia.next(leitura(20, { offRoute: true }), 8), ['recalculando']);
  assert.equal(guia.next(leitura(10, { offRoute: true }), 8), null);
  guia.resetRoute();
  assert.deepEqual(guia.next(leitura(100), 8), ['em-100', 'vire-direita']);
});

test('a chegada diz o lugar certo de cada trecho, uma vez só, e depois a voz descansa', () => {
  for (const [trecho, fala] of [['pickup', 'chegou-embarque'], ['destination', 'chegou-destino']]) {
    const guia = createVoiceGuide(trecho);
    assert.deepEqual(guia.next(leitura(5, { arrived: true }), 2), [fala]);
    assert.equal(guia.next(leitura(5, { arrived: true }), 0), null);
    assert.equal(guia.next(leitura(90), 3), null, 'GPS oscilando na porta não volta a dar ordem');
  }
});

test('sem gravação que diga a verdade, fica calada', () => {
  assert.equal(maneuverClip({ type: 'roundabout' }), null);
  assert.equal(maneuverClip({ type: 'roundabout', exit: 5 }), null);
  assert.equal(maneuverClip({ type: 'continue', modifier: 'straight' }), null);
  assert.equal(maneuverClip({ type: 'arrive' }), null);
  assert.equal(maneuverClip({ type: 'fork', modifier: 'left' }), 'mantenha-esquerda');
});

test('toda gravação listada existe no app', () => {
  const pasta = new URL('../assets/sounds/navegacao/', import.meta.url);
  const nomes = [...readFileSync(new URL('../src/navigation/voiceClips.ts', import.meta.url), 'utf8').matchAll(/navegacao\/([\w-]+)\.mp3/g)].map((m) => m[1]);
  assert.equal(nomes.length, 19);
  for (const nome of nomes) assert.ok(existsSync(new URL(`${nome}.mp3`, pasta)), nome);
});
