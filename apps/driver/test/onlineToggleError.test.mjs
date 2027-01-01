// M05/F06: o texto e a ação do aviso quando "Ficar online"/"Ficar offline" falha
// (`src/components/home/onlineToggleError.ts`) — antes desta fatia a Home só dava `console.warn`, sem
// nada na tela (achado real). Roda com: npm test --workspace=apps/driver (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forcedOfflineAction, forcedOfflineMessage, onlineToggleErrorMessage } from '../src/components/home/onlineToggleError.ts';

test('permissão de localização negada: pede para abrir as configurações', () => {
  const info = onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: 'denied' });
  assert.equal(info.action, 'open_settings');
  assert.match(info.message, /localização/i);
});

test('GPS desligado: "Tentar de novo" (não configurações — o sistema não tem uma tela própria pra isso)', () => {
  const info = onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: 'services_disabled' });
  assert.equal(info.action, 'retry');
  assert.match(info.message, /GPS/);
});

test('sem sinal (timeout/position_unavailable): mesma mensagem de "tentar de novo", sem configurações', () => {
  const timeout = onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: 'timeout' });
  const unavailable = onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: 'position_unavailable' });
  assert.equal(timeout.action, 'retry');
  assert.equal(unavailable.action, 'retry');
  assert.equal(timeout.message, unavailable.message);
});

test('recusa do servidor (409 conflict) usa o motivo, nunca a mensagem genérica', () => {
  const notApproved = onlineToggleErrorMessage({ kind: 'conflict', reason: 'driver_not_approved' });
  const expired = onlineToggleErrorMessage({ kind: 'conflict', reason: 'document_expired' });
  const offerPending = onlineToggleErrorMessage({ kind: 'conflict', reason: 'offer_pending' });
  assert.match(notApproved.message, /cadastro/i);
  assert.match(expired.message, /document/i);
  assert.match(offerPending.message, /oferta/i);
  assert.equal(notApproved.action, 'retry');
  assert.equal(expired.action, 'retry');
  assert.equal(offerPending.action, 'retry');
});

test('contrato da foto do motorista (01/01/2027): as três recusas novas de PUT availability levam à tela certa', () => {
  const photoRequired = onlineToggleErrorMessage({ kind: 'conflict', reason: 'photo_required' });
  assert.equal(photoRequired.action, 'go_photo');
  assert.match(photoRequired.message, /foto/i);

  const photoUnderReview = onlineToggleErrorMessage({ kind: 'conflict', reason: 'photo_under_review' });
  assert.equal(photoUnderReview.action, 'retry');
  assert.match(photoUnderReview.message, /análise/i);

  const selfieRequired = onlineToggleErrorMessage({ kind: 'conflict', reason: 'selfie_required' });
  assert.equal(selfieRequired.action, 'go_selfie');
  assert.match(selfieRequired.message, /selfie/i);
});

test('erro desconhecido/rede: mensagem genérica, nunca quebra', () => {
  const network = onlineToggleErrorMessage({ kind: 'network', retryable: true });
  const unknown = onlineToggleErrorMessage({ kind: 'unknown', message: 'boom' });
  assert.equal(typeof network.message, 'string');
  assert.equal(typeof unknown.message, 'string');
  assert.equal(network.action, 'retry');
  assert.equal(unknown.action, 'retry');
});

test('pausa por cancelamentos: diz a hora de voltar; sem ela, não inventa', () => {
  const until = new Date(2027, 0, 1, 14, 30);
  assert.match(forcedOfflineMessage({ reason: 'cancel_limit', pausedUntil: until.toISOString() }), /às 14:30\.$/);
  assert.match(forcedOfflineMessage({ reason: 'cancel_limit' }), /mais tarde/);
});

test('selfie_required (forçado offline pelo servidor, N20): texto nunca diz que foi um passageiro, e tem ação própria', () => {
  const message = forcedOfflineMessage({ reason: 'selfie_required' });
  assert.match(message, /selfie/i);
  assert.doesNotMatch(message, /passageiro/i);
  assert.equal(forcedOfflineAction('selfie_required'), 'go_selfie');
  assert.equal(forcedOfflineAction('document_expired'), undefined);
  assert.equal(forcedOfflineAction(null), undefined);
});
