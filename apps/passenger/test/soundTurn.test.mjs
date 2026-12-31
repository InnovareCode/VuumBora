// Um aviso não corta o som do anterior (`src/notifications/soundTurn.ts`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSoundTurn } from '../src/notifications/soundTurn.ts';

function clock() {
  let at = 1_000;
  const waits = [];
  return { waits, now: () => at, advance: (ms) => { at += ms; }, wait: (ms) => new Promise((resolve) => waits.push({ ms, go: () => { at += ms; resolve(); } })) };
}

test('"perto" logo depois do aceite espera a voz acabar', async () => {
  const c = clock();
  const turn = createSoundTurn(c.now, c.wait);
  assert.equal(await turn.take(2_200), true);
  c.advance(300);
  const near = turn.take(0);
  assert.equal(c.waits[0].ms, 1_900);
  c.waits[0].go();
  assert.equal(await near, true);
});

test('dois na espera: só o mais novo sai; corrida encerrada cancela a espera e libera o próximo', async () => {
  const c = clock();
  const turn = createSoundTurn(c.now, c.wait);
  await turn.take(2_200);
  const near = turn.take(0);
  const arrived = turn.take(2_200);
  c.waits.forEach((w) => w.go());
  assert.deepEqual([await near, await arrived], [false, true]);
  const late = turn.take(0);
  turn.reset();
  c.waits.at(-1).go();
  assert.equal(await late, false);
  assert.equal(await turn.take(0), true);
  assert.equal(c.waits.length, 3);
});

test('os sons terminam em silêncio (cortado no meio, a voz parava de repente)', () => {
  for (const name of ['corrida_aceita', 'motorista_chegou']) {
    const wav = readFileSync(new URL(`../assets/sounds/${name}.wav`, import.meta.url));
    let peak = 0;
    for (let i = wav.length - 200; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
    assert.ok(peak < 700, `${name} termina com volume ${peak}`);
  }
});
