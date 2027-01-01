/**
 * Detalhe de UMA conferência de selfie RENDERIZADO: abre já buscando as fotos (é o clique de "abrir" que
 * audita, não um botão extra), as três decisões, conflito (alguém decidiu enquanto a confirmação estava
 * aberta) e "não encontrada" quando o item não está mais na fila.
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { button, buttons, click, render, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { AuthProvider } from '../src/context/AuthContext';
import { IdentityCheckDetailPage } from '../src/pages/IdentityCheckDetailPage';
import type { Api, AdminIdentityCheckSummary, IdentityCheckPort, Result } from '../src/api';
import type { AdminRole } from '../src/api/types';

const PERMISSION = 'Seu usuário não tem permissão para ver isto.';
const CHECK_ID = 'check-1';
const DRIVER_NAME = 'Ana Exemplo';

const ok = <T,>(data: T): Result<T> => ({ ok: true, data, origin: 'real' });
const forbidden = <T,>(): Result<T> => ({ ok: false, error: { kind: 'forbidden' } });
const conflict = <T,>(): Result<T> => ({ ok: false, error: { kind: 'conflict', reason: 'invalid_transition' } });

function check(overrides: Partial<AdminIdentityCheckSummary> = {}): AdminIdentityCheckSummary {
  return { checkId: CHECK_ID, driverId: 'drv-1', driverName: DRIVER_NAME, reason: 'periodic', submittedAt: new Date(Date.now() - 3600e3).toISOString(), ...overrides };
}

function fakeApi(role: AdminRole, overrides: Partial<IdentityCheckPort> = {}) {
  const calls = { list: 0, view: 0, decide: 0 };
  const base: IdentityCheckPort = {
    async list() {
      return ok({ items: [check()] });
    },
    async view() {
      return ok({ selfieUrl: 'data:image/svg+xml,selfie', photoUrl: 'data:image/svg+xml,foto', expiresAt: new Date(Date.now() + 300_000).toISOString() });
    },
    async decide(checkId, decision) {
      return ok({ checkId, decision });
    },
  };
  const merged = { ...base, ...overrides };
  const identityCheck: IdentityCheckPort = {
    list: async (...a) => {
      calls.list += 1;
      return merged.list(...a);
    },
    view: async (...a) => {
      calls.view += 1;
      return merged.view(...a);
    },
    decide: async (...a) => {
      calls.decide += 1;
      return merged.decide(...a);
    },
  };
  const api = { mode: 'http', auth: { me: async () => ok({ id: 'adm-1', name: 'Admin', email: 'admin@exemplo.invalid', role }) }, identityCheck } as unknown as Api;
  return { api, calls };
}

let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});

async function openDetail(role: AdminRole, overrides: Partial<IdentityCheckPort> = {}) {
  const { api, calls } = fakeApi(role, overrides);
  const page = createElement(Routes, null, createElement(Route, { path: '/identity-checks/:checkId', element: createElement(IdentityCheckDetailPage) }));
  const router = createElement(MemoryRouter, { initialEntries: [`/identity-checks/${CHECK_ID}`] }, page);
  view = await render(createElement(ApiProvider, { api, children: createElement(AuthProvider, { children: router }) }));
  return { calls, view };
}

describe('IdentityCheckDetailPage: permissão', () => {
  test('list com 403: só o erro de permissão', async () => {
    await openDetail('suporte', { list: async () => forbidden() });
    assert.ok(view!.text().includes(PERMISSION));
  });

  test('view com 403: some tudo, só o erro de permissão', async () => {
    const { calls } = await openDetail('dono', { view: async () => forbidden() });
    assert.equal(calls.view, 1, 'abrir já busca as fotos, sem clique extra');
    const text = view!.text();
    assert.equal(text.includes(DRIVER_NAME), false);
    assert.ok(text.includes(PERMISSION));
  });
});

describe('IdentityCheckDetailPage: não encontrada', () => {
  test('checkId que não está na fila: aviso de não encontrada, sem os três botões', async () => {
    await openDetail('dono', { list: async () => ok({ items: [] }) });
    assert.ok(view!.text().includes('Conferência não encontrada'));
    assert.equal(buttons(view!.container, 'É a mesma pessoa').length, 0);
  });
});

describe('IdentityCheckDetailPage: abre já mostrando as fotos e os três botões', () => {
  test('busca as fotos sem precisar de clique extra', async () => {
    const { calls } = await openDetail('dono');
    assert.equal(calls.view, 1);
    assert.ok(buttons(view!.container, 'É a mesma pessoa').length === 1);
    assert.ok(buttons(view!.container, 'Não dá para ver bem').length === 1);
    assert.ok(buttons(view!.container, 'É outra pessoa').length === 1);
  });
});

describe('IdentityCheckDetailPage: decisões', () => {
  for (const [caso, photoUrl] of [['sem foto aprovada', null], ['com as duas imagens', 'data:image/svg+xml,foto']] as const) {
    test(`${caso}: dizer se é a mesma pessoa só com as duas imagens na tela`, async () => {
      const { view: page } = await openDetail('dono', {
        view: async () => ok({ selfieUrl: 'data:image/svg+xml,selfie', photoUrl, expiresAt: new Date(Date.now() + 300_000).toISOString() }),
      });
      const bloqueado = photoUrl === null;
      for (const label of ['É a mesma pessoa', 'É outra pessoa']) assert.equal(button(page.container, label).hasAttribute('disabled'), bloqueado, label);
      assert.equal(button(page.container, 'Não dá para ver bem').hasAttribute('disabled'), false);
    });
  }

  test('"É a mesma pessoa" confirma e mostra o aviso de sucesso', async () => {
    const { calls } = await openDetail('dono');
    await click(button(view!.container, 'É a mesma pessoa'));
    await click(button(view!.container, 'Confirmar'));
    assert.equal(calls.decide, 1);
    assert.ok(view!.text().includes(`Confirmado: é ${DRIVER_NAME}`));
    // Decidido: os botões de ação somem (nada para decidir de novo).
    assert.equal(buttons(view!.container, 'É a mesma pessoa').length, 0);
  });

  test('"É outra pessoa" avisa a suspensão no texto, antes de confirmar', async () => {
    await openDetail('dono');
    await click(button(view!.container, 'É outra pessoa'));
    assert.ok(view!.text().includes('será suspensa na hora'), 'o diálogo precisa avisar a consequência antes do clique');
    await click(button(view!.container, 'Confirmar e suspender'));
    assert.ok(view!.text().includes(`A conta de ${DRIVER_NAME} foi suspensa.`));
  });

  test('"Não dá para ver bem" pede nova selfie', async () => {
    await openDetail('dono');
    await click(button(view!.container, 'Não dá para ver bem'));
    await click(button(view!.container, 'Pedir nova selfie'));
    assert.ok(view!.text().includes('vai precisar enviar outra selfie'));
  });

  test('conflito: alguém decidiu enquanto a confirmação estava aberta', async () => {
    let decideCalls = 0;
    await openDetail('dono', {
      decide: async () => {
        decideCalls += 1;
        return conflict();
      },
      list: async () => {
        // Primeira carga mostra o item; depois do conflito, ele já saiu da fila (decidido por outra pessoa).
        return decideCalls === 0 ? ok({ items: [check()] }) : ok({ items: [] });
      },
    });
    await click(button(view!.container, 'É a mesma pessoa'));
    await click(button(view!.container, 'Confirmar'));
    const text = view!.text();
    assert.ok(text.includes('já foi decidida'), 'faltou o aviso de conflito');
    assert.equal(buttons(view!.container, 'É a mesma pessoa').length, 0, 'não oferece decidir de novo depois do conflito');
  });
});
