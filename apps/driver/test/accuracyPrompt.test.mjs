// Recusar a "Precisão de localização" do Google não pode impedir a leitura do GPS (`src/location/accuracyPrompt.ts`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAccuracyPrompt } from '../src/location/accuracyPrompt.ts';

function setup(port, timeoutMs) {
  const calls = [];
  const offer = createAccuracyPrompt(
    {
      networkEnabled: async () => port.enabled ?? false,
      prompt: () => {
        calls.push('janela');
        return (port.prompt ?? (async () => undefined))();
      },
    },
    timeoutMs,
  );
  return { calls, offer };
}

test('recusou: não lança, e não pergunta de novo na mesma abertura do app', async () => {
  const s = setup({ prompt: () => Promise.reject(new Error('recusou')) });
  await s.offer();
  await s.offer();
  assert.deepEqual(s.calls, ['janela']);
});

test('localização por rede já ligada: nenhuma janela', async () => {
  const s = setup({ enabled: true });
  await s.offer();
  assert.deepEqual(s.calls, []);
});

test('janela sem resposta: segue depois do prazo em vez de travar', async () => {
  const s = setup({ prompt: () => new Promise(() => undefined) }, 20);
  await s.offer();
  assert.deepEqual(s.calls, ['janela']);
});
