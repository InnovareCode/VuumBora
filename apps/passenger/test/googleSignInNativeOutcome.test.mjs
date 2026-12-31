// Mapeamento puro do Credential Manager (fatia L0) -> GoogleSignInOutcome (`src/auth/googleSignInNativeOutcome.ts`).
// Nenhum destes objetos vem de `react-native-nitro-google-signin` de verdade (esse import quebra sob
// `node --import tsx --test`, ver a memória bug_react_native_import_quebra_node_test) — só os códigos/mensagens
// que a biblioteca documenta devolver. A prova AO VIVO (build + aparelho) fica para a fatia I1.
// Roda com: npm test --workspace=apps/passenger (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  messageForCancelled,
  outcomeForNativeError,
  outcomeForNoAccount,
  outcomeForSuccess,
  outcomeForUserCancelled,
} from '../src/auth/googleSignInNativeOutcome.ts';

test('sucesso devolve o idToken inteiro, não só o status', () => {
  assert.deepEqual(outcomeForSuccess('jwt-fake'), { status: 'success', idToken: 'jwt-fake' });
});

test('sem credencial salva depois do createAccount(): no_account, sem reason nenhum', () => {
  assert.deepEqual(outcomeForNoAccount(), { status: 'no_account' });
});

test('cancelamento pela pessoa: reason "user"', () => {
  assert.deepEqual(outcomeForUserCancelled(), { status: 'cancelled', reason: 'user' });
});

test('PLAY_SERVICES_NOT_AVAILABLE: cancelled com reason no_play_services', () => {
  assert.deepEqual(outcomeForNativeError('PLAY_SERVICES_NOT_AVAILABLE'), {
    status: 'cancelled',
    reason: 'no_play_services',
  });
});

test('sem código, mensagem de interrupção (GetCredentialInterruptedException): reason network, best-effort', () => {
  assert.deepEqual(outcomeForNativeError(undefined, 'Credential request was interrupted. Retry the sign-in.'), {
    status: 'cancelled',
    reason: 'network',
  });
});

test('mensagem de interrupção só conta quando NÃO há código — código sempre vence', () => {
  assert.deepEqual(outcomeForNativeError('DEVELOPER_ERROR', 'request was interrupted'), {
    status: 'cancelled',
    reason: 'unknown',
  });
});

test('código de configuração errada (SHA-1/client ID): genérico, não inventa causa pro usuário', () => {
  assert.deepEqual(outcomeForNativeError('DEVELOPER_ERROR', 'wrong audience'), {
    status: 'cancelled',
    reason: 'unknown',
  });
});

test('ONE_TAP_START_FAILED sem pista de rede na mensagem: genérico unknown', () => {
  assert.deepEqual(outcomeForNativeError('ONE_TAP_START_FAILED', 'Unexpected credential type: x'), {
    status: 'cancelled',
    reason: 'unknown',
  });
});

test('sem código nem mensagem nenhuma: genérico unknown', () => {
  assert.deepEqual(outcomeForNativeError(), { status: 'cancelled', reason: 'unknown' });
});

test('só quem fechou por vontade própria fica sem aviso; toda falha explica o que fazer', () => {
  assert.equal(messageForCancelled('user'), null);
  assert.equal(messageForCancelled(undefined), null);
  const avisos = ['no_play_services', 'network', 'unknown'].map((reason) => messageForCancelled(reason));
  for (const aviso of avisos) assert.match(aviso, /tente de novo/i);
  assert.equal(new Set(avisos).size, 3);
});
