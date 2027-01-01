/**
 * Fila de conferência de selfie RENDERIZADA (react-dom + DOM mínimo + MemoryRouter + AuthProvider de
 * verdade) contra uma porta falsa: permissão por papel, vazio, aviso de passageiro destacado e o link
 * para o detalhe.
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { findAll, render, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { AuthProvider } from '../src/context/AuthContext';
import { IdentityChecksQueuePage } from '../src/pages/IdentityChecksQueuePage';
import type { Api, AdminIdentityCheckSummary, IdentityCheckPort, Result } from '../src/api';
import type { AdminRole } from '../src/api/types';

const PERMISSION = 'Seu usuário não tem permissão para ver isto.';

const ok = <T,>(data: T): Result<T> => ({ ok: true, data, origin: 'real' });
const forbidden = <T,>(): Result<T> => ({ ok: false, error: { kind: 'forbidden' } });

function check(overrides: Partial<AdminIdentityCheckSummary> = {}): AdminIdentityCheckSummary {
  return { checkId: 'check-1', driverId: 'drv-1', driverName: 'Ana Exemplo', reason: 'periodic', submittedAt: new Date(Date.now() - 3600e3).toISOString(), ...overrides };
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

async function open(role: AdminRole, overrides: Partial<IdentityCheckPort> = {}) {
  const { api, calls } = fakeApi(role, overrides);
  view = await render(
    createElement(ApiProvider, { api, children: createElement(AuthProvider, { children: createElement(MemoryRouter, null, createElement(IdentityChecksQueuePage)) }) }),
  );
  return { calls, view };
}

describe('IdentityChecksQueuePage: papel sem acesso', () => {
  for (const role of ['financeiro', 'suporte', 'operacao'] as const) {
    test(`${role}: nenhum dado na tela, só o erro de permissão`, async () => {
      const { calls } = await open(role, { list: async () => forbidden() });
      assert.equal(calls.list, 1);
      const text = view!.text();
      assert.equal(text.includes('Ana Exemplo'), false, 'nome vazou na tela');
      assert.ok(text.includes(PERMISSION));
    });
  }
});

describe('IdentityChecksQueuePage: estado vazio', () => {
  test('lista vazia mostra o aviso, sem tabela', async () => {
    await open('dono', { list: async () => ok({ items: [] }) });
    const text = view!.text();
    assert.ok(text.includes('Nenhuma selfie esperando conferência'));
    assert.equal(findAll(view!.container, (el) => el.tagName === 'TABLE').length, 0);
  });
});

describe('IdentityChecksQueuePage: caminho feliz', () => {
  test('mostra o motorista, o motivo "De rotina" e o link para o detalhe', async () => {
    await open('dono', { list: async () => ok({ items: [check()] }) });
    const text = view!.text();
    assert.ok(text.includes('Ana Exemplo'));
    assert.ok(text.includes('De rotina'));
    const link = findAll(view!.container, (el) => el.tagName === 'A')[0];
    assert.equal(link?.getAttribute('href'), '/identity-checks/check-1');
  });

  test('aviso de passageiro aparece destacado, antes da de rotina (ordem do servidor)', async () => {
    await open('dono', {
      list: async () =>
        ok({
          items: [
            check({ checkId: 'check-1', driverName: 'Ana Exemplo', reason: 'passenger_report' }),
            check({ checkId: 'check-2', driverName: 'Bruno Exemplo', reason: 'periodic' }),
          ],
        }),
    });
    const text = view!.text();
    assert.ok(text.includes('Aviso de passageiro'));
    assert.ok(text.indexOf('Ana Exemplo') < text.indexOf('Bruno Exemplo'), 'a tela não reordena o que o servidor mandou');
  });
});
