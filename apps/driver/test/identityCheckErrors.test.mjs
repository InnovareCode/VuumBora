// Contrato da foto do motorista (01/01/2027): texto e ação de cada erro da selfie de conferência
// (`src/onboarding/identityCheckErrors.ts`). A tela ramifica pelo `kind`/`code`, nunca pela mensagem do servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeIdentityCheckError } from '../src/onboarding/identityCheckErrors.ts';

test('selfie_not_required (409): o pedido já não existe mais — volta ao painel, nunca tenta de novo', () => {
  const view = describeIdentityCheckError('upload_url', { kind: 'conflict', reason: 'selfie_not_required', code: 'selfie_not_required' });
  assert.equal(view.action, 'go_home');
  assert.match(view.message, /não há mais/i);
});

test('upload_missing (409) no submit: manda enviar de novo, sem pedir outra selfie', () => {
  const view = describeIdentityCheckError('submit', { kind: 'conflict', reason: 'upload_missing', code: 'upload_missing' });
  assert.equal(view.action, 'restart_upload');
});

test('URL vencida (403 upload_url_expired): recomeça o envio, não pede selfie nova', () => {
  const view = describeIdentityCheckError('upload', { kind: 'forbidden', code: 'upload_url_expired' });
  assert.equal(view.action, 'restart_upload');
  assert.match(view.message, /tempo/i);
});

test('not_found (404) no submit: o envio sumiu — só tirar outra selfie resolve', () => {
  const view = describeIdentityCheckError('submit', { kind: 'not_found', code: 'not_found' });
  assert.equal(view.action, 'retake');
});

test('file_too_large (validation) na hora de pedir a URL: tirar outra, nunca "tentar de novo" com a mesma', () => {
  const view = describeIdentityCheckError('upload_url', { kind: 'validation', fields: { sizeBytes: 'grande' }, code: 'file_too_large' });
  assert.equal(view.action, 'retake');
  assert.match(view.message, /2 MB/);
});

test('sessão expirada (401): pede para entrar de novo, nunca "tentar de novo" sozinho', () => {
  const view = describeIdentityCheckError('submit', { kind: 'unauthorized' });
  assert.equal(view.action, 'sign_in');
});

test('rede, indisponível e desconhecido: nunca quebram, e o envio sem rede oferece reenviar (não só "tentar de novo" genérico)', () => {
  const network = describeIdentityCheckError('upload', { kind: 'network', retryable: true });
  assert.equal(network.action, 'restart_upload');
  const unavailable = describeIdentityCheckError('submit', { kind: 'unavailable', retryable: true });
  assert.equal(unavailable.action, 'retry');
  const unknown = describeIdentityCheckError('submit', { kind: 'unknown', message: 'boom' });
  assert.equal(unknown.action, 'retry');
});
