// M05/F06: o texto e a ação do aviso quando "Ficar online"/"Ficar offline" falha
// (`src/components/home/onlineToggleError.ts`) — antes desta fatia a Home só dava `console.warn`, sem
// nada na tela (achado real). Roda com: npm test --workspace=apps/driver (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forcedOfflineMessage, onlineToggleErrorMessage } from '../src/components/home/onlineToggleError.ts';

test('permissão de localização negada: pede para abrir as configurações', () => {
  const info = onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: 'denied' });
  assert.equal(info.openSettings, true);
  assert.match(info.message, /localização/i);
});

test('GPS desligado: "Tentar de novo" (não configurações — o sistema não tem uma tela própria pra isso)', () => {
  const info = onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: 'services_disabled' });
  assert.equal(info.openSettings, false);
  assert.match(info.message, /GPS/);
});

test('sem sinal (timeout/position_unavailable): mesma mensagem de "tentar de novo", sem configurações', () => {
  const timeout = onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: 'timeout' });
  const unavailable = onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: 'position_unavailable' });
  assert.equal(timeout.openSettings, false);
  assert.equal(unavailable.openSettings, false);
  assert.equal(timeout.message, unavailable.message);
});

test('recusa do servidor (409 conflict) usa o motivo, nunca a mensagem genérica', () => {
  const notApproved = onlineToggleErrorMessage({ kind: 'conflict', reason: 'driver_not_approved' });
  const expired = onlineToggleErrorMessage({ kind: 'conflict', reason: 'document_expired' });
  const offerPending = onlineToggleErrorMessage({ kind: 'conflict', reason: 'offer_pending' });
  assert.match(notApproved.message, /cadastro/i);
  assert.match(expired.message, /document/i);
  assert.match(offerPending.message, /oferta/i);
});

test('erro desconhecido/rede: mensagem genérica, nunca quebra', () => {
  const network = onlineToggleErrorMessage({ kind: 'network', retryable: true });
  const unknown = onlineToggleErrorMessage({ kind: 'unknown', message: 'boom' });
  assert.equal(typeof network.message, 'string');
  assert.equal(typeof unknown.message, 'string');
  assert.equal(network.openSettings, false);
  assert.equal(unknown.openSettings, false);
});

test('pausa por cancelamentos: diz a hora de voltar; sem ela, não inventa', () => {
  const until = new Date(2027, 0, 1, 14, 30);
  assert.match(forcedOfflineMessage({ reason: 'cancel_limit', pausedUntil: until.toISOString() }), /às 14:30\.$/);
  assert.match(forcedOfflineMessage({ reason: 'cancel_limit' }), /mais tarde/);
});
