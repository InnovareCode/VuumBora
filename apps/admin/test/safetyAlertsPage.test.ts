/**
 * Quadro `ops.sos` (§8/C15) RENDERIZADO (react-dom + DOM mínimo + MemoryRouter + AuthProvider de
 * verdade) contra uma porta falsa — o que `safetyAlert.test.ts` (mock/validador) não cobre:
 *
 *  - `SafetyAlertsPage` devolve erro de permissão (tela inteira, não só a chamada) quando o PAPEL não
 *    é `dono`/`operacao`.
 *  - Resposta fora do contrato (`contract_mismatch`) cai em `ErrorState`, nunca em tabela vazia nem
 *    "undefined" na tela.
 *  - Estado vazio aparece quando a lista vem vazia.
 *  - "Carregar mais" busca a página seguinte e ACRESCENTA ao fim (nunca substitui a primeira página).
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { button, buttons, click, findAll, render, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { AuthProvider } from '../src/context/AuthContext';
import { SafetyAlertsPage } from '../src/pages/SafetyAlertsPage';
import type { Api, Result, SafetyAlertPort } from '../src/api';
import type { AdminRole } from '../src/api/types';
import type { AdminSafetyAlertSummary, SafetyAlertListPage } from '../src/api/safetyAlertTypes';
import { formatShortId } from '../src/lib/format';

const TRIP_ID = '11111111-1111-4111-8111-111111111111';
const TRIP_SHORT_ID = formatShortId(TRIP_ID);
const RAISED_BY_ID = 'conta-sigilosa';
const PERMISSION = 'Seu usuário não tem permissão para ver isto.';
const CONTRACT = 'Este painel e a API estão em versões diferentes.';

const ok = <T,>(data: T): Result<T> => ({ ok: true, data, origin: 'real' });
const forbidden = <T,>(): Result<T> => ({ ok: false, error: { kind: 'forbidden' } });
const contractMismatch = <T,>(): Result<T> => ({ ok: false, error: { kind: 'contract_mismatch' } });

function alert(overrides: Partial<AdminSafetyAlertSummary> = {}): AdminSafetyAlertSummary {
  return { alertId: 'sos-1', tripId: TRIP_ID, kind: 'sos', raisedByRole: 'passenger', raisedById: RAISED_BY_ID, createdAt: new Date().toISOString(), ...overrides };
}

function fakeApi(role: AdminRole, overrides: Partial<SafetyAlertPort> = {}) {
  const calls = { list: 0 };
  const base: SafetyAlertPort = {
    async list() {
      return ok<SafetyAlertListPage>({ items: [alert()] });
    },
  };
  const merged = { ...base, ...overrides };
  const safetyAlert: SafetyAlertPort = {
    list: async (...a) => {
      calls.list += 1;
      return merged.list(...a);
    },
  };
  const api = { mode: 'http', auth: { me: async () => ok({ id: 'adm-1', name: 'Admin', email: 'admin@exemplo.invalid', role }) }, safetyAlert } as unknown as Api;
  return { api, calls };
}

let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});

async function open(role: AdminRole, overrides: Partial<SafetyAlertPort> = {}) {
  const { api, calls } = fakeApi(role, overrides);
  view = await render(
    createElement(ApiProvider, { api, children: createElement(AuthProvider, { children: createElement(MemoryRouter, null, createElement(SafetyAlertsPage)) }) }),
  );
  return { calls, view };
}

describe('SafetyAlertsPage: papel sem acesso', () => {
  for (const role of ['financeiro', 'suporte', 'revisor_documentos'] as const) {
    test(`${role}: nenhum dado de alerta na tela, só o erro de permissão`, async () => {
      const { calls } = await open(role, { list: async () => forbidden() });
      assert.equal(calls.list, 1);
      const text = view!.text();
      assert.equal(text.includes(RAISED_BY_ID), false, 'raisedById vazou na tela');
      assert.ok(text.includes(PERMISSION), 'faltou o erro de permissão');
      assert.equal(buttons(view!.container, 'Tentar de novo').length, 0, '403 não deveria oferecer retry');
    });
  }
});

describe('SafetyAlertsPage: resposta fora do contrato', () => {
  test('contract_mismatch cai em erro, nunca em tela vazia "de sucesso" nem em "undefined"', async () => {
    await open('dono', { list: async () => contractMismatch() });
    const text = view!.text();
    assert.ok(text.includes(CONTRACT), 'faltou a mensagem de incompatibilidade');
    assert.equal(text.includes('undefined'), false, 'vazou "undefined" na tela');
    assert.equal(findAll(view!.container, (el) => el.tagName === 'TABLE').length, 0, 'não deveria haver tabela nenhuma');
    assert.equal(text.includes('Nenhum alerta de segurança'), false, 'erro não pode se disfarçar de vazio');
  });
});

describe('SafetyAlertsPage: estado vazio', () => {
  test('lista vazia mostra o aviso de "nenhum alerta", sem tabela', async () => {
    await open('operacao', { list: async () => ok<SafetyAlertListPage>({ items: [] }) });
    const text = view!.text();
    assert.ok(text.includes('Nenhum alerta de segurança'));
    assert.equal(findAll(view!.container, (el) => el.tagName === 'TABLE').length, 0);
  });
});

describe('SafetyAlertsPage: caminho feliz', () => {
  test('mostra a corrida (link) e quem acionou', async () => {
    await open('dono', { list: async () => ok<SafetyAlertListPage>({ items: [alert()] }) });
    const text = view!.text();
    assert.ok(text.includes(TRIP_SHORT_ID), 'faltou o id curto da corrida');
    assert.ok(text.includes('Passageiro'), 'faltou o rótulo de quem acionou');
    const link = findAll(view!.container, (el) => el.tagName === 'A')[0];
    assert.ok(link, 'faltou o link para a corrida');
    assert.equal(link?.getAttribute('href'), `/trips/${TRIP_ID}`);
  });

  test('sem "point": mostra "Sem localização", não um objeto nem "undefined"', async () => {
    await open('dono', { list: async () => ok<SafetyAlertListPage>({ items: [alert()] }) });
    const text = view!.text();
    assert.ok(text.includes('Sem localização'));
    assert.equal(text.includes('undefined'), false);
  });

  test('driver_mismatch mostra o selo "Não é o motorista da foto", não "SOS"', async () => {
    await open('dono', { list: async () => ok<SafetyAlertListPage>({ items: [alert({ kind: 'driver_mismatch' })] }) });
    const text = view!.text();
    assert.ok(text.includes('Não é o motorista da foto'), 'faltou o selo de driver_mismatch');
  });
});

describe('SafetyAlertsPage: "Carregar mais" acrescenta, nunca substitui', () => {
  test('segunda página some ao fim da lista, a primeira continua visível', async () => {
    // IDs usam um prefixo distinto DENTRO dos 8 primeiros caracteres: `formatShortId` corta ali, e o
    // teste precisa continuar achando cada página depois do corte.
    const page1Id = 'pagina11-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const page2Id = 'pagina22-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const page1 = alert({ alertId: 'sos-1', raisedById: page1Id });
    const page2 = alert({ alertId: 'sos-2', raisedById: page2Id, tripId: '22222222-2222-4222-8222-222222222222' });
    let call = 0;
    const { calls } = await open('dono', {
      list: async (input) => {
        call += 1;
        if (call === 1) {
          assert.equal(input?.cursor, undefined, 'primeira carga não deveria mandar cursor');
          return ok<SafetyAlertListPage>({ items: [page1], nextCursor: 'sos-1' });
        }
        assert.equal(input?.cursor, 'sos-1', '"Carregar mais" deveria mandar o nextCursor recebido');
        return ok<SafetyAlertListPage>({ items: [page2] });
      },
    });
    assert.ok(view!.text().includes(formatShortId(page1Id)));
    assert.equal(buttons(view!.container, 'Carregar mais').length, 1);
    await click(button(view!.container, 'Carregar mais'));
    const text = view!.text();
    assert.ok(text.includes(formatShortId(page1Id)), 'a primeira página não deveria desaparecer');
    assert.ok(text.includes(formatShortId(page2Id)), 'faltou a segunda página');
    assert.equal(calls.list, 2);
    assert.equal(buttons(view!.container, 'Carregar mais').length, 0, 'sem nextCursor, o botão deveria sumir');
  });
});

describe('SafetyAlertsPage: 403 tardio (depois de já ter mostrado dado)', () => {
  test('sucesso na carga inicial, 403 na atualização manual: a tabela não pode continuar visível', async () => {
    let calls = 0;
    await open('dono', {
      list: async () => {
        calls += 1;
        return calls === 1 ? ok<SafetyAlertListPage>({ items: [alert()] }) : forbidden();
      },
    });
    assert.ok(view!.text().includes(TRIP_SHORT_ID), 'a primeira carga devia ter aparecido');
    await click(button(view!.container, 'Atualizar'));
    const text = view!.text();
    assert.equal(text.includes(TRIP_SHORT_ID), false, '403 tardio não pode deixar a linha do alerta na tela');
    assert.ok(text.includes(PERMISSION));
  });
});
