/**
 * `BlockPassengerDialog`/`UnblockPassengerDialog` RENDERIZADOS (react-dom + DOM mínimo) contra uma
 * `AdminPassengerPort` falsa — o que `adminPassenger.test.ts` (porta/mock/validador/http) não cobre:
 * a mensagem que cada erro de NEGÓCIO vira NA TELA, não só o `kind` do `Result`.
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { button, click, findAll, render, type as typeInto, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { BlockPassengerDialog } from '../src/components/passengers/BlockPassengerDialog';
import { UnblockPassengerDialog } from '../src/components/passengers/UnblockPassengerDialog';
import type { Api, AdminPassengerPort, Result } from '../src/api';

const PASSENGER_ID = 'p1';

function fakeApi(overrides: Partial<AdminPassengerPort>) {
  const base: AdminPassengerPort = {
    async block() {
      throw new Error('block não mockado neste teste');
    },
    async unblock() {
      throw new Error('unblock não mockado neste teste');
    },
  };
  const adminPassenger: AdminPassengerPort = { ...base, ...overrides };
  return { mode: 'http', adminPassenger } as unknown as Api;
}

let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});

describe('BlockPassengerDialog: 403 own_registration vira a mensagem certa na tela (não o onForbidden genérico)', () => {
  test('o diálogo continua aberto e mostra "Ninguém decide sobre o próprio cadastro."', async () => {
    let onForbiddenCalls = 0;
    let onBlockedCalls = 0;
    const result: Result<never> = { ok: false, error: { kind: 'own_registration' } };
    const api = fakeApi({ block: async () => result });
    view = await render(
      createElement(ApiProvider, {
        api,
        children: createElement(BlockPassengerDialog, {
          passengerId: PASSENGER_ID,
          onBlocked: () => (onBlockedCalls += 1),
          onForbidden: () => (onForbiddenCalls += 1),
          onClose: () => {},
        }),
      }),
    );

    const textarea = findAll(view.container, (el) => el.tagName === 'TEXTAREA')[0]!;
    await typeInto(textarea, 'Comportamento abusivo relatado por um motorista.');
    await click(button(view.container, 'Confirmar bloqueio'));

    assert.ok(view.text().includes('Ninguém decide sobre o próprio cadastro.'), 'faltou a mensagem de own_registration na tela');
    assert.equal(onForbiddenCalls, 0, 'own_registration NÃO é o 403 de papel — não pode fechar a tela inteira como se fosse');
    assert.equal(onBlockedCalls, 0);
    assert.equal(findAll(view.container, (el) => el.getAttribute('role') === 'dialog').length, 1, 'o diálogo continua aberto para o operador tentar de novo ou cancelar');
  });
});

describe('BlockPassengerDialog: 403 forbidden (sem papel) fecha a tela inteira, diferente de own_registration', () => {
  test('onForbidden é chamado', async () => {
    let onForbiddenCalls = 0;
    const result: Result<never> = { ok: false, error: { kind: 'forbidden' } };
    const api = fakeApi({ block: async () => result });
    view = await render(
      createElement(ApiProvider, {
        api,
        children: createElement(BlockPassengerDialog, { passengerId: PASSENGER_ID, onBlocked: () => {}, onForbidden: () => (onForbiddenCalls += 1), onClose: () => {} }),
      }),
    );
    const textarea = findAll(view.container, (el) => el.tagName === 'TEXTAREA')[0]!;
    await typeInto(textarea, 'Comportamento abusivo relatado por um motorista.');
    await click(button(view.container, 'Confirmar bloqueio'));
    assert.equal(onForbiddenCalls, 1);
  });
});

describe('UnblockPassengerDialog: 409 passenger_not_blocked vira "Este passageiro não está bloqueado."', () => {
  test('mensagem exata na tela, diálogo continua aberto', async () => {
    let onUnblockedCalls = 0;
    const result: Result<never> = { ok: false, error: { kind: 'conflict', reason: 'passenger_not_blocked' } };
    const api = fakeApi({ unblock: async () => result });
    view = await render(
      createElement(ApiProvider, {
        api,
        children: createElement(UnblockPassengerDialog, { passengerId: PASSENGER_ID, onUnblocked: () => (onUnblockedCalls += 1), onForbidden: () => {}, onClose: () => {} }),
      }),
    );
    await click(button(view.container, 'Confirmar desbloqueio'));
    assert.ok(view.text().includes('Este passageiro não está bloqueado.'));
    assert.equal(onUnblockedCalls, 0);
  });

  test('outro conflito (reason diferente) cai na mensagem genérica, não na específica', async () => {
    const result: Result<never> = { ok: false, error: { kind: 'conflict', reason: 'algo_inesperado' } };
    const api = fakeApi({ unblock: async () => result });
    view = await render(
      createElement(ApiProvider, { api, children: createElement(UnblockPassengerDialog, { passengerId: PASSENGER_ID, onUnblocked: () => {}, onForbidden: () => {}, onClose: () => {} }) }),
    );
    await click(button(view.container, 'Confirmar desbloqueio'));
    assert.equal(view.text().includes('Este passageiro não está bloqueado.'), false);
    assert.ok(view.text().includes('a informação mudou'), 'esperava a mensagem genérica de conflito (errorMessage)');
  });
});

describe('UnblockPassengerDialog: sucesso chama onUnblocked com o dado devolvido', () => {
  test('caminho feliz', async () => {
    let received: unknown;
    const data = { passengerId: PASSENGER_ID, status: 'active' as const, unblockedAt: '2026-12-04T12:00:00.000Z' };
    const api = fakeApi({ unblock: async () => ({ ok: true, data, origin: 'mock' }) });
    view = await render(
      createElement(ApiProvider, { api, children: createElement(UnblockPassengerDialog, { passengerId: PASSENGER_ID, onUnblocked: (u) => (received = u), onForbidden: () => {}, onClose: () => {} }) }),
    );
    await click(button(view.container, 'Confirmar desbloqueio'));
    assert.deepEqual(received, data);
  });
});
