import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clamp, dragProgress, nextCollapsedAfterRelease } from '../src/collapsePanelGesture';

test('clamp: nunca sai da faixa', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(clamp(0.4, 0, 1), 0.4);
});

test('dragProgress: segue o dedo a partir de onde o progresso estava, nunca do zero', () => {
  assert.equal(dragProgress(0, 0, 200), 0);
  assert.equal(dragProgress(0.5, 0, 200), 0.5);
  assert.ok(Math.abs(dragProgress(0.5, 100, 200) - 1) < 0.001);
  assert.equal(dragProgress(0.5, -1000, 200), 0); // não passa de 0, mesmo com puxão enorme para cima
  assert.equal(dragProgress(0.5, 1000, 200), 1); // nem de 1, para baixo
});

test('toque (sem arrastar de verdade) sempre alterna, nunca olha progresso/velocidade', () => {
  assert.equal(
    nextCollapsedAfterRelease({ dragMoved: false, progress: 0.9, velocityY: 5, currentlyCollapsed: false, flingVelocity: 0.5 }),
    true,
  );
  assert.equal(
    nextCollapsedAfterRelease({ dragMoved: false, progress: 0.1, velocityY: -5, currentlyCollapsed: true, flingVelocity: 0.5 }),
    false,
  );
});

test('arrasto rápido para baixo recolhe mesmo sem cruzar a metade do caminho', () => {
  assert.equal(
    nextCollapsedAfterRelease({ dragMoved: true, progress: 0.2, velocityY: 0.8, currentlyCollapsed: false, flingVelocity: 0.5 }),
    true,
  );
});

test('arrasto rápido para cima expande mesmo perto do fim do recolhimento', () => {
  assert.equal(
    nextCollapsedAfterRelease({ dragMoved: true, progress: 0.8, velocityY: -0.8, currentlyCollapsed: true, flingVelocity: 0.5 }),
    false,
  );
});

test('arrasto devagar (sem fling): decide pela metade do caminho', () => {
  assert.equal(
    nextCollapsedAfterRelease({ dragMoved: true, progress: 0.6, velocityY: 0.1, currentlyCollapsed: false, flingVelocity: 0.5 }),
    true,
  );
  assert.equal(
    nextCollapsedAfterRelease({ dragMoved: true, progress: 0.4, velocityY: 0.1, currentlyCollapsed: true, flingVelocity: 0.5 }),
    false,
  );
});

test('arrasto que volta e solta bem no meio do caminho (0.5 exato): não recolhe — é preciso passar da metade', () => {
  assert.equal(
    nextCollapsedAfterRelease({ dragMoved: true, progress: 0.5, velocityY: 0, currentlyCollapsed: false, flingVelocity: 0.5 }),
    false,
  );
});
