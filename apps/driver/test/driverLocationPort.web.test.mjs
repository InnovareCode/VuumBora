// Porta de localização CONTÍNUA do motorista no web (`src/location/driverLocationPort.web.ts`) — a
// prévia de desenvolvimento (não a entrega real, que é Android/iOS, ver JSDoc do arquivo). Sem
// `navigator.geolocation` nenhuma chamada finge sucesso (`unavailable` honesto); com um geolocation de
// mentira, a captura contínua chama `onFix` a cada intervalo, no formato que `LocationSender.enqueue`
// espera. Roda com: npm test --workspace=apps/driver (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { driverLocationPort } from '../src/location/driverLocationPort.web.ts';

// `navigator` global do Node (18+) só tem getter — precisa de `defineProperty` pra poder trocar.
function withNavigator(navigator, fn) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true, writable: true });
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
      else delete globalThis.navigator;
    });
}

test('sem navigator.geolocation: permission/currentPosition/startTracking falham honesto, nunca fingem sucesso', async () => {
  await withNavigator({}, async () => {
    assert.equal(await driverLocationPort.permission(), 'unavailable');
    assert.deepEqual(await driverLocationPort.currentPosition(), { ok: false, reason: 'unavailable' });
    assert.deepEqual(await driverLocationPort.startTracking({ intervalMs: 10, onFix: () => assert.fail('nunca deveria chamar onFix') }), {
      ok: false,
      reason: 'unavailable',
    });
  });
});

test('negada (code 1): currentPosition devolve reason "denied"', async () => {
  const fakeGeolocation = {
    getCurrentPosition: (_success, failure) => failure({ code: 1 }),
  };
  await withNavigator({ geolocation: fakeGeolocation }, async () => {
    assert.deepEqual(await driverLocationPort.currentPosition(), { ok: false, reason: 'denied' });
  });
});

test('fix válido: point/at/mocked no formato de LocationFix, sem heading/speed/accuracy ausentes', async () => {
  const fakePosition = {
    coords: { latitude: -5.8, longitude: -35.2, accuracy: 12.4, heading: null, speed: null },
    timestamp: 1_700_000_000_000,
  };
  const fakeGeolocation = {
    getCurrentPosition: (success) => success(fakePosition),
  };
  await withNavigator({ geolocation: fakeGeolocation }, async () => {
    const result = await driverLocationPort.currentPosition();
    assert.equal(result.ok, true);
    assert.deepEqual(result.fix, {
      point: { latitude: -5.8, longitude: -35.2 },
      accuracyM: 12,
      at: new Date(1_700_000_000_000).toISOString(),
      mocked: false,
    });
  });
});

test('heading/speed/accuracy -1 (sentinela de "desconhecido" em várias plataformas): omite o campo, nunca manda -1', async () => {
  const fakePosition = {
    coords: { latitude: -5.8, longitude: -35.2, accuracy: -1, heading: -1, speed: -1 },
    timestamp: 1_700_000_000_000,
  };
  const fakeGeolocation = { getCurrentPosition: (success) => success(fakePosition) };
  await withNavigator({ geolocation: fakeGeolocation }, async () => {
    const result = await driverLocationPort.currentPosition();
    assert.equal(result.ok, true);
    assert.deepEqual(result.fix, {
      point: { latitude: -5.8, longitude: -35.2 },
      at: new Date(1_700_000_000_000).toISOString(),
      mocked: false,
    });
    assert.ok(!('heading' in result.fix), 'heading -1 tem que ficar AUSENTE, nunca -1 (o servidor recusa o lote inteiro)');
    assert.ok(!('speedMps' in result.fix), 'speedMps -1 tem que ficar AUSENTE');
    assert.ok(!('accuracyM' in result.fix), 'accuracyM -1 tem que ficar AUSENTE');
  });
});

test('startTracking: chama onFix a cada intervalo; stopTracking para de chamar', async () => {
  let reads = 0;
  const fakeGeolocation = {
    getCurrentPosition: (success) => {
      reads += 1;
      success({ coords: { latitude: 1, longitude: 2, accuracy: 5, heading: null, speed: null }, timestamp: Date.now() });
    },
  };
  await withNavigator({ geolocation: fakeGeolocation }, async () => {
    const fixes = [];
    const result = await driverLocationPort.startTracking({ intervalMs: 20, onFix: (fix) => fixes.push(fix) });
    assert.deepEqual(result, { ok: true });
    // Espera as duas leituras, não um tempo fixo: com a máquina ocupada, 70 ms rendiam uma só.
    const limit = Date.now() + 5_000;
    while (fixes.length < 2 && Date.now() < limit) await new Promise((resolve) => setTimeout(resolve, 5));
    await driverLocationPort.stopTracking();
    const readsAtStop = reads;
    assert.ok(fixes.length >= 2, `esperava >=2 fixes, teve ${fixes.length}`);
    await new Promise((resolve) => setTimeout(resolve, 50)); // depois de parar, não deveria ler de novo
    assert.equal(reads, readsAtStop);
  });
});
