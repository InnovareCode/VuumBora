// Motor de guiamento (F3, docs/plano-navegacao-no-app.md): cenários de ponta a ponta com rotas
// sintéticas montadas à mão (nenhuma resposta gravada da Mapbox — ver fixtures.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuidanceEngine } from '../src/navigation/guidance/guidanceEngine.ts';
import { buildRoute, fixAt, metersToPoint } from './guidance/fixtures.ts';
import { distanceM } from '../src/navigation/guidance/geometry.ts';

const NOW = 1_735_000_000_000; // qualquer epoch fixo — o relógio SEMPRE entra por parâmetro.
const FAST = 10; // m/s, acima do limiar de 2 m/s da regra de "saiu da rota"

test('reta: rumo constante, distância até a manobra cai, cada fala sai uma única vez', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 1000],
    ],
    [{ startIdx: 0, endIdx: 1, voice: [{ atDistanceM: 500, text: 'em 500 metros, chegue ao destino' }, { atDistanceM: 100, text: 'em 100 metros, chegue ao destino' }] }],
  );
  const engine = createGuidanceEngine(route);
  const spoken = [];
  for (let y = 0; y <= 1000; y += 50) {
    const state = engine.update(fixAt(0, y, { speedMps: FAST }), NOW);
    assert.ok(Math.abs(state.bearingDeg - 0) < 0.5, `rumo deveria ser norte (0°) em y=${y}`);
    assert.ok(Math.abs(state.distanceFromRouteM) < 0.5);
    assert.ok(Math.abs(state.distanceToManeuverM - (1000 - y)) < 1);
    assert.equal(state.offRoute, false);
    if (state.speak) spoken.push(state.speak.text);
  }
  assert.deepEqual(spoken, ['em 500 metros, chegue ao destino', 'em 100 metros, chegue ao destino']);
});

test('curva: o passo avança exatamente na esquina e o rumo muda de leste para norte', () => {
  const route = buildRoute(
    [
      [0, 0],
      [100, 0],
      [100, 100],
    ],
    [
      { startIdx: 0, endIdx: 1 },
      { startIdx: 1, endIdx: 2, type: 'turn', modifier: 'left' },
    ],
  );
  const engine = createGuidanceEngine(route);

  let state = engine.update(fixAt(50, 0, { speedMps: FAST }), NOW);
  assert.equal(state.currentStep.index, 0);
  assert.ok(Math.abs(state.bearingDeg - 90) < 0.5, 'leste antes da curva');

  state = engine.update(fixAt(100, 30, { speedMps: FAST }), NOW + 1000);
  assert.equal(state.currentStep.index, 1, 'depois da esquina já é o passo seguinte');
  assert.ok(Math.abs(state.bearingDeg - 0) < 0.5, 'norte depois da curva');
  assert.equal(state.nextStep, null);
});

test('retorno: na perna de volta (paralela, 5 m da perna de ida), a projeção não salta para a perna de ida', () => {
  const outward = Array.from({ length: 21 }, (_, i) => [i * 10, 0]); // (0,0) .. (200,0)
  const connector = [
    [200, -2],
    [200, -5],
  ];
  const back = Array.from({ length: 21 }, (_, i) => [200 - i * 10, -5]); // (200,-5) .. (0,-5)
  const points = [...outward, ...connector, ...back];
  const route = buildRoute(points, [
    { startIdx: 0, endIdx: 20, type: 'continue' },
    { startIdx: 20, endIdx: 22, type: 'uturn' },
    { startIdx: 22, endIdx: 43, type: 'continue' },
  ]);
  const engine = createGuidanceEngine(route);

  // Anda a perna de ida inteira para o motor "aprender" o índice por onde o motorista está.
  for (let x = 0; x <= 200; x += 10) engine.update(fixAt(x, 0, { speedMps: FAST }), NOW);

  // Na volta (y=-5), mesmo a só 5 m da perna de ida (y=0), tem que ficar na linha certa.
  for (let x = 200; x >= 0; x -= 10) {
    const state = engine.update(fixAt(x, -5, { speedMps: FAST }), NOW);
    assert.ok(state.distanceFromRouteM < 1, `em x=${x} a distância até a rota deveria ser ~0, veio ${state.distanceFromRouteM}`);
    assert.equal(state.currentStep.index, 2, `em x=${x} já devia estar no passo da volta`);
  }
});

test('rotatória: a distância até a saída cai sem voltar a subir, mesmo perto de fechar a volta', () => {
  const center = [0, 0];
  const radius = 20;
  const sweepDeg = 300; // entra e sai em pontos diferentes do círculo
  const steps = 30;
  const loop = Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (sweepDeg * i) / steps;
    const rad = (angle * Math.PI) / 180;
    return [center[0] + radius * Math.sin(rad), center[1] + radius * (1 - Math.cos(rad))];
  });
  // Sai na direção TANGENTE do último trecho do laço (não num ponto qualquer) — senão a cauda de
  // saída pode, por acidente, passar perto de outro ponto do próprio laço e o teste mediria a
  // ambiguidade errada, não o que "rotatória" pretende provar.
  const [lastX, lastY] = loop[loop.length - 1];
  const [prevX, prevY] = loop[loop.length - 2];
  const tangentLength = Math.hypot(lastX - prevX, lastY - prevY) || 1;
  const tangentX = (lastX - prevX) / tangentLength;
  const tangentY = (lastY - prevY) / tangentLength;
  const exitTail = [[lastX + tangentX * 50, lastY + tangentY * 50]];
  const points = [...loop, ...exitTail];
  const route = buildRoute(points, [{ startIdx: 0, endIdx: points.length - 1, type: 'roundabout', exit: 3 }]);
  const engine = createGuidanceEngine(route);

  let previousDistanceToManeuverM = Infinity;
  for (const [x, y] of loop) {
    const state = engine.update(fixAt(x, y, { speedMps: FAST }), NOW);
    // Tolerância maior que nos outros testes: o polyline arredonda para precisão 5 (~1 m por eixo) e
    // o arco do círculo discretizado em segmentos retos já se afasta um pouco da curva verdadeira.
    assert.ok(state.distanceFromRouteM < 5, `ponto da rotatória deveria estar perto da linha (veio ${state.distanceFromRouteM})`);
    assert.ok(state.distanceToManeuverM <= previousDistanceToManeuverM + 0.5, 'a distância até a saída não pode voltar a subir dando a volta');
    previousDistanceToManeuverM = state.distanceToManeuverM;
  }
});

test('rota que cruza a si mesma: no ponto de cruzamento, continua no passo em que já estava, não pula para o outro', () => {
  const legA = Array.from({ length: 21 }, (_, i) => [0, i * 10]); // idx 0..20: (0,0)..(0,200) — cruza em idx10=(0,100)
  const filler = Array.from({ length: 60 }, (_, i) => [-500 - i, 200]); // idx 21..80: bem longe, não volta perto
  const legB = Array.from({ length: 21 }, (_, i) => [(i - 10) * 10, 100]); // idx 81..101: (-100,100)..(100,100) — cruza em idx91=(0,100)
  const points = [...legA, ...filler, ...legB];
  const route = buildRoute(points, [
    { startIdx: 0, endIdx: 20 },
    { startIdx: 81, endIdx: 101 },
  ]);
  const engine = createGuidanceEngine(route);

  for (let y = 0; y <= 190; y += 10) {
    const state = engine.update(fixAt(0, y, { speedMps: FAST }), NOW);
    assert.equal(state.currentStep.index, 0, `em y=${y} (mesmo ponto geográfico do cruzamento em y=100) tinha que continuar no passo 0`);
  }
});

test('GPS ruidoso: jitter pequeno em volta da linha não derruba a rota nem trava o avanço do passo', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 500],
    ],
    [{ startIdx: 0, endIdx: 1 }],
  );
  const engine = createGuidanceEngine(route);
  const jitterPatternM = [3, -2, 1, -3, 2, -1, 0, 2, -2, 1];
  let lastDistanceRemainingM = Infinity;
  for (let i = 0; i <= 50; i++) {
    const y = i * 10;
    const jitter = jitterPatternM[i % jitterPatternM.length];
    const state = engine.update(fixAt(jitter, y, { accuracyM: 8, speedMps: FAST }), NOW);
    assert.equal(state.offRoute, false, `jitter de poucos metros não deveria sair da rota (y=${y})`);
    assert.ok(state.distanceRemainingM <= lastDistanceRemainingM + 5, 'o restante não pode voltar a crescer por causa do ruído');
    lastDistanceRemainingM = state.distanceRemainingM;
  }
  assert.ok(lastDistanceRemainingM < 20, 'ao fim do trecho, quase não devia sobrar distância');
});

test('parado: GPS a 45 m da rota mas velocidade zero nunca marca "saiu da rota"', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 500],
    ],
    [{ startIdx: 0, endIdx: 1 }],
  );
  const engine = createGuidanceEngine(route);
  for (let i = 0; i < 20; i++) {
    const state = engine.update(fixAt(45, 100, { speedMps: 0 }), NOW + i * 1000);
    assert.equal(state.offRoute, false, 'parado (0 m/s) não conta para a regra de saída, mesmo longe da linha');
  }
});

test('GPS impreciso: accuracy grande alarga a tolerância e não marca "saiu da rota" à toa', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 500],
    ],
    [{ startIdx: 0, endIdx: 1 }],
  );
  const engine = createGuidanceEngine(route);
  // 150 m da linha, mas accuracy=100 → limiar = max(40, 2*100) = 200 m, então 150 m está dentro.
  for (let i = 0; i < 5; i++) {
    const state = engine.update(fixAt(150, 100, { accuracyM: 100, speedMps: FAST }), NOW + i * 2000);
    assert.equal(state.offRoute, false, 'accuracy ruim tem que alargar a tolerância, não travar em falso positivo');
  }
});

test('salto: avanço grande mas plausível dentro da janela de busca acompanha o passo certo sem travar', () => {
  const points = Array.from({ length: 60 }, (_, i) => [0, i * 10]); // (0,0) .. (0,590)
  const route = buildRoute(points, [{ startIdx: 0, endIdx: points.length - 1 }]);
  const engine = createGuidanceEngine(route);
  engine.update(fixAt(0, 0, { speedMps: FAST }), NOW);
  // pula direto para 300 m à frente (bem dentro da janela de busca) — simula um GPS que só reportou de novo depois de um tempo em alta velocidade.
  const state = engine.update(fixAt(0, 300, { speedMps: 30 }), NOW + 5000);
  assert.ok(state.distanceFromRouteM < 1);
  assert.ok(Math.abs(state.distanceToManeuverM - (590 - 300)) < 1);
});

test('salto: teleporte implausível para bem longe da rota não trava o motor e mede a rota como distante', () => {
  const points = Array.from({ length: 60 }, (_, i) => [0, i * 10]);
  const route = buildRoute(points, [{ startIdx: 0, endIdx: points.length - 1 }]);
  const engine = createGuidanceEngine(route);
  engine.update(fixAt(0, 0, { speedMps: FAST }), NOW);
  const state = engine.update(fixAt(5000, 5000, { speedMps: FAST }), NOW + 1000);
  assert.ok(state.distanceFromRouteM > 1000, 'teleporte para longe tem que medir uma distância grande até a rota, não travar nem dar erro');
});

test('saída de rota: confirma só depois de 3 leituras seguidas (ou 8s) rápido e fora da faixa', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 500],
    ],
    [{ startIdx: 0, endIdx: 1 }],
  );
  const engine = createGuidanceEngine(route);
  engine.update(fixAt(0, 100, { speedMps: FAST }), NOW);
  let state = engine.update(fixAt(80, 110, { speedMps: FAST }), NOW + 1000); // 1ª leitura fora (>40m)
  assert.equal(state.offRoute, false);
  state = engine.update(fixAt(80, 120, { speedMps: FAST }), NOW + 2000); // 2ª leitura fora
  assert.equal(state.offRoute, false);
  state = engine.update(fixAt(80, 130, { speedMps: FAST }), NOW + 3000); // 3ª leitura fora → confirma
  assert.equal(state.offRoute, true);
});

test('saída de rota: volta para dentro da faixa antes da 3ª leitura não recalcula à toa', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 500],
    ],
    [{ startIdx: 0, endIdx: 1 }],
  );
  const engine = createGuidanceEngine(route);
  engine.update(fixAt(0, 100, { speedMps: FAST }), NOW);
  let state = engine.update(fixAt(80, 110, { speedMps: FAST }), NOW + 1000); // 1ª leitura fora
  assert.equal(state.offRoute, false);
  state = engine.update(fixAt(5, 120, { speedMps: FAST }), NOW + 2000); // volta para dentro da faixa
  assert.equal(state.offRoute, false);
  state = engine.update(fixAt(80, 130, { speedMps: FAST }), NOW + 3000); // fora de novo, mas é só a 1ª desde que voltou
  assert.equal(state.offRoute, false, 'o contador tem que ter zerado quando voltou — isto é o que evita recalcular à toa');
});

test('saída de rota: 8 segundos fora conta mesmo com menos de 3 leituras', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 500],
    ],
    [{ startIdx: 0, endIdx: 1 }],
  );
  const engine = createGuidanceEngine(route);
  let state = engine.update(fixAt(80, 100, { speedMps: FAST }), NOW); // 1ª leitura fora, abre o relógio
  assert.equal(state.offRoute, false);
  state = engine.update(fixAt(80, 100, { speedMps: FAST }), NOW + 9000); // só a 2ª leitura, mas passaram 9s
  assert.equal(state.offRoute, true);
});

test('saída de rota e volta: depois de confirmada, uma leitura dentro da faixa limpa a saída', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 500],
    ],
    [{ startIdx: 0, endIdx: 1 }],
  );
  const engine = createGuidanceEngine(route);
  for (let i = 0; i < 3; i++) engine.update(fixAt(80, 100 + i * 10, { speedMps: FAST }), NOW + i * 1000);
  const confirmed = engine.update(fixAt(80, 130, { speedMps: FAST }), NOW + 3000);
  assert.equal(confirmed.offRoute, true);
  const back = engine.update(fixAt(0, 140, { speedMps: FAST }), NOW + 4000);
  assert.equal(back.offRoute, false);
});

test('chegada: só a menos de 30 m do alvo', () => {
  const route = buildRoute(
    [
      [0, 0],
      [0, 500],
    ],
    [{ startIdx: 0, endIdx: 1 }],
  );
  const engine = createGuidanceEngine(route);
  let state = engine.update(fixAt(0, 400, { speedMps: FAST }), NOW);
  assert.equal(state.arrived, false);
  state = engine.update(fixAt(0, 475, { speedMps: FAST }), NOW + 1000);
  assert.equal(state.arrived, true);
  state = engine.update(fixAt(25, 500, { speedMps: 0 }), NOW + 2000);
  assert.equal(state.arrived, true, 'ainda dentro dos 30 m, mesmo fora da linha e parado');
});

test('traço: começa no carro e encurta conforme ele anda, sem as curvas já feitas', () => {
  const engine = createGuidanceEngine(buildRoute([[0, 0], [100, 0], [100, 100]], [{ startIdx: 0, endIdx: 2 }]));
  const start = engine.update(fixAt(10, 0), 0).ahead;
  const later = engine.update(fixAt(100, 40), 5_000).ahead;
  assert.equal(start.length, 3);
  assert.equal(later.length, 2, 'a esquina que ficou para trás sai do traço');
  assert.ok(distanceM(start[0], metersToPoint(10, 0)) < 1);
  assert.ok(distanceM(later[0], metersToPoint(100, 40)) < 1);
});
