// Garantia de segurança do modo da corrida (C10, `src/ride/mode.ts`): preview/production SEMPRE caem em
// http, sem escape — é a MESMA garantia que `assertRideModeIsHttp` (metro.config.js) daria por troca de
// módulo, só que aqui decidida em tempo de execução (ver JSDoc de `mode.ts` para o porquê). Roda com:
// npm test --workspace=apps/driver (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rideModeConfig } from '../src/ride/mode.ts';

function withEnv(vars, fn) {
  const previous = {};
  for (const key of Object.keys(vars)) {
    previous[key] = process.env[key];
    if (vars[key] === undefined) delete process.env[key];
    else process.env[key] = vars[key];
  }
  try {
    return fn();
  } finally {
    for (const key of Object.keys(previous)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

function withDev(value, fn) {
  const previous = globalThis.__DEV__;
  globalThis.__DEV__ = value;
  try {
    return fn();
  } finally {
    globalThis.__DEV__ = previous;
  }
}

test('development sem override: mock (padrão de sempre)', () => {
  withDev(true, () => {
    withEnv({ EXPO_PUBLIC_DRIVER_RIDE_MODE: undefined }, () => {
      assert.deepEqual(rideModeConfig(), { mode: 'mock' });
    });
  });
});

test('development com EXPO_PUBLIC_DRIVER_RIDE_MODE=http: http, lendo EXPO_PUBLIC_API_URL', () => {
  withDev(true, () => {
    withEnv({ EXPO_PUBLIC_DRIVER_RIDE_MODE: 'http', EXPO_PUBLIC_API_URL: 'http://localhost:3101' }, () => {
      const config = rideModeConfig();
      assert.equal(config.mode, 'http');
      assert.equal(config.baseUrl, 'http://localhost:3101');
      assert.equal(config.allowInsecureHttp, true); // __DEV__ verdadeiro
    });
  });
});

test('development com qualquer outro valor da variável: mock (só "http" liga o override)', () => {
  withDev(true, () => {
    withEnv({ EXPO_PUBLIC_DRIVER_RIDE_MODE: 'alguma-coisa' }, () => {
      assert.deepEqual(rideModeConfig(), { mode: 'mock' });
    });
  });
});

test('!__DEV__ (preview/production): SEMPRE http, mesmo com a variável de override ausente ou errada — sem escape', () => {
  withDev(false, () => {
    withEnv({ EXPO_PUBLIC_DRIVER_RIDE_MODE: undefined, EXPO_PUBLIC_API_URL: 'https://api.vuumbora.com.br' }, () => {
      const config = rideModeConfig();
      assert.equal(config.mode, 'http');
      assert.equal(config.allowInsecureHttp, false); // __DEV__ falso: nunca aceita http: em claro
    });
  });
});

test('!__DEV__ sem EXPO_PUBLIC_API_URL: lança (falha fechado, não finge mock)', () => {
  withDev(false, () => {
    withEnv({ EXPO_PUBLIC_API_URL: undefined }, () => {
      assert.throws(() => rideModeConfig(), /EXPO_PUBLIC_API_URL/);
    });
  });
});
