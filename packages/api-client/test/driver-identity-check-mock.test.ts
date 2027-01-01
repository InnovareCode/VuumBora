/**
 * `createMockDriverIdentityCheck` (contrato da foto do motorista, 01/01/2027): selfie de conferência — só existe
 * pedido aberto por `control.request`, nunca por iniciativa do motorista. Caminho feliz e cada erro do catálogo.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockDriverIdentityCheck } from '../src/driver/identity-check-mock-adapter';
import { DRIVER_IDENTITY_CHECK_ERRORS } from '../src/driver/onboarding-types';
import { catalogError } from '../src/server-error';

const SHA = 'ab'.repeat(32);
const REQUEST = { contentType: 'image/jpeg' as const, sizeBytes: 200_000, sha256: SHA };

describe('createMockDriverIdentityCheck', () => {
  test('sem pedido aberto, requestUploadUrl recusa com selfie_not_required — a tela não chega a oferecer a câmera', async () => {
    const { port } = createMockDriverIdentityCheck();
    const result = await port.requestUploadUrl(REQUEST);
    assert.deepEqual(result, { ok: false, error: { kind: 'conflict', reason: 'selfie_not_required', code: 'selfie_not_required' } });
  });

  test('caminho feliz: control.request abre o pedido (papel do servidor), upload-url → upload → submit', async () => {
    const { port, control } = createMockDriverIdentityCheck();
    const checkId = control.request('periodic');
    assert.deepEqual(control.current(), { checkId, reason: 'periodic', state: 'open' });

    const target = await port.requestUploadUrl(REQUEST);
    assert.ok(target.ok && target.data.checkId === checkId);
    assert.equal(target.ok && target.data.method, 'PUT');

    const uploaded = await (target.ok ? port.upload(target.data, { uri: 'file:///selfie.jpg' }) : Promise.resolve({ ok: false as const }));
    assert.ok(uploaded.ok);

    const submitted = await port.submit(checkId);
    assert.deepEqual(submitted, { ok: true, data: { status: 'submitted' }, origin: 'mock' });
    assert.equal(control.current()?.state, 'submitted');

    // Já submetido: pedir de novo a URL volta a recusar (não há mais pedido ABERTO).
    const again = await port.requestUploadUrl(REQUEST);
    assert.equal(again.ok, false);
  });

  test('pedido aberto é idempotente (mesmo checkId) até ser submetido; motivo não troca', () => {
    const { control } = createMockDriverIdentityCheck();
    const first = control.request('periodic');
    const second = control.request('passenger_report');
    assert.equal(first, second);
    assert.equal(control.current()?.reason, 'periodic');
  });

  test('tamanho acima de 2 MiB: file_too_large (validation); tipo diferente de image/jpeg: invalid_body', async () => {
    const { port, control } = createMockDriverIdentityCheck();
    control.request('periodic');
    const tooBig = await port.requestUploadUrl({ ...REQUEST, sizeBytes: 3 * 1024 * 1024 });
    assert.deepEqual(!tooBig.ok && tooBig.error, catalogError(DRIVER_IDENTITY_CHECK_ERRORS, 'file_too_large'));
    const wrongType = await port.requestUploadUrl({ ...REQUEST, contentType: 'image/png' as never });
    assert.deepEqual(!wrongType.ok && wrongType.error, catalogError(DRIVER_IDENTITY_CHECK_ERRORS, 'invalid_body'));
  });

  test('submit sem o envio correspondente: upload_missing (conflict); checkId de outro pedido (ou inexistente): not_found', async () => {
    const { port, control } = createMockDriverIdentityCheck();
    const checkId = control.request('periodic');
    await port.requestUploadUrl(REQUEST); // pede a URL, mas NÃO envia
    const missing = await port.submit(checkId);
    assert.deepEqual(!missing.ok && missing.error, catalogError(DRIVER_IDENTITY_CHECK_ERRORS, 'upload_missing'));
    const notFound = await port.submit('chk-inexistente');
    assert.deepEqual(!notFound.ok && notFound.error, catalogError(DRIVER_IDENTITY_CHECK_ERRORS, 'not_found'));
  });

  test('URL vencida, sem rede e arquivo corrompido: failNextUpload força cada caminho', async () => {
    const { port, control } = createMockDriverIdentityCheck();
    const checkId = control.request('periodic');
    const target = await port.requestUploadUrl(REQUEST);
    assert.ok(target.ok);

    control.failNextUpload('network');
    const offline = await port.upload(target.data, { uri: 'file:///selfie.jpg' });
    assert.equal(!offline.ok && offline.error.kind, 'network');

    control.failNextUpload('expired_url');
    const expired = await port.upload(target.data, { uri: 'file:///selfie.jpg' });
    assert.deepEqual(expired, { ok: false, error: { kind: 'forbidden', code: 'upload_url_expired' } });

    control.failNextUpload('corrupted');
    const corrupted = await port.upload(target.data, { uri: 'file:///selfie.jpg' });
    assert.ok(corrupted.ok); // o mock só marca o objeto com outro hash — quem acusa é o `submit`
    const submitted = await port.submit(checkId);
    assert.deepEqual(!submitted.ok && submitted.error, catalogError(DRIVER_IDENTITY_CHECK_ERRORS, 'upload_missing'));
  });

  test('failNext força QUALQUER código do catálogo (ou rede), uma vez só', async () => {
    const { port, control } = createMockDriverIdentityCheck();
    control.request('periodic');
    for (const code of Object.keys(DRIVER_IDENTITY_CHECK_ERRORS) as (keyof typeof DRIVER_IDENTITY_CHECK_ERRORS)[]) {
      control.failNext(code);
      const result = await port.requestUploadUrl(REQUEST);
      assert.deepEqual(!result.ok && result.error, catalogError(DRIVER_IDENTITY_CHECK_ERRORS, code), code);
    }
    control.failNext('network');
    const network = await port.requestUploadUrl(REQUEST);
    assert.equal(!network.ok && network.error.kind, 'network');
  });
});
