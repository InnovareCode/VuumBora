/**
 * Operação ao vivo (C15) RENDERIZADA (react-dom + DOM mínimo + MemoryRouter + AuthProvider de verdade)
 * contra uma porta falsa — o que `adminTrip.test.ts` (mock/validadores) não cobre:
 *
 *  - `ActiveTripsPage`/`TripDetailPage` desaparecem (menu) e devolvem erro de permissão quando o PAPEL
 *    não é `dono`/`operacao` — não só a chamada de rede, a TELA inteira.
 *  - Resposta fora do contrato (`contract_mismatch`) nunca renderiza "undefined" nem lista vazia
 *    disfarçada de sucesso — cai em `ErrorState`, igual a qualquer outro erro.
 *  - "Cancelar corrida" só aparece quando o PRÓPRIO front checa papel E fase (`canOperateTrips` +
 *    `CANCELLABLE_BY_ADMIN`), e um 403 devolvido NO MEIO do diálogo de cancelamento tira a tela do ar
 *    (mesmo padrão do cadastro do motorista, D7).
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { button, buttons, click, findAll, render, type as typeInto, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { AuthProvider } from '../src/context/AuthContext';
import { ActiveTripsPage } from '../src/pages/ActiveTripsPage';
import { TripDetailPage } from '../src/pages/TripDetailPage';
import type { Api, AdminTripPort, Result } from '../src/api';
import type { AdminRole } from '../src/api/types';
import type { AdminTripDetail, AdminTripSummary } from '../src/api/adminTripTypes';
import { formatShortId } from '../src/lib/format';

const TRIP_ID = '11111111-1111-4111-8111-111111111111';
const TRIP_SHORT_ID = formatShortId(TRIP_ID);
const PASSENGER_ID = 'passageiro-sigiloso';
const DRIVER_ID = 'motorista-sigiloso';
const PERMISSION = 'Seu usuário não tem permissão para ver isto.';
const CONTRACT = 'Este painel e a API estão em versões diferentes.';

const ok = <T,>(data: T): Result<T> => ({ ok: true, data, origin: 'real' });
const forbidden = <T,>(): Result<T> => ({ ok: false, error: { kind: 'forbidden' } });
const contractMismatch = <T,>(): Result<T> => ({ ok: false, error: { kind: 'contract_mismatch' } });

function summary(overrides: Partial<AdminTripSummary> = {}): AdminTripSummary {
  return { tripId: TRIP_ID, status: 'in_progress', passengerId: PASSENGER_ID, driverId: DRIVER_ID, categoryId: 'vuumbora', requestedAt: new Date().toISOString(), ...overrides };
}

function detail(overrides: Partial<AdminTripDetail> = {}): AdminTripDetail {
  return {
    ...summary(),
    origin: { label: 'Casa', address: 'Rua das Dunas, 10' },
    destination: { label: 'Trabalho', address: 'Av. Litorânea, 200' },
    events: [{ fromStatus: null, toStatus: 'requested', actorType: 'passenger', actorId: PASSENGER_ID, reason: null, createdAt: new Date().toISOString() }],
    rating: null,
    ...overrides,
  };
}

function fakeApi(role: AdminRole, overrides: Partial<AdminTripPort> = {}) {
  const calls = { activeTrips: 0, trip: 0, cancel: 0 };
  const base: AdminTripPort = {
    async activeTrips() {
      return ok([summary()]);
    },
    async trip() {
      return ok(detail());
    },
    async cancel() {
      return ok({ status: 'cancelled' as const });
    },
  };
  const merged = { ...base, ...overrides };
  const adminTrip: AdminTripPort = {
    activeTrips: async (...a) => {
      calls.activeTrips += 1;
      return merged.activeTrips(...a);
    },
    trip: async (...a) => {
      calls.trip += 1;
      return merged.trip(...a);
    },
    cancel: async (...a) => {
      calls.cancel += 1;
      return merged.cancel(...a);
    },
  };
  const api = { mode: 'http', auth: { me: async () => ok({ id: 'adm-1', name: 'Admin', email: 'admin@exemplo.invalid', role }) }, adminTrip } as unknown as Api;
  return { api, calls };
}

let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});

async function openList(role: AdminRole, overrides: Partial<AdminTripPort> = {}) {
  const { api, calls } = fakeApi(role, overrides);
  view = await render(createElement(ApiProvider, { api, children: createElement(AuthProvider, { children: createElement(MemoryRouter, null, createElement(ActiveTripsPage)) }) }));
  return { calls, view };
}

async function openDetail(role: AdminRole, overrides: Partial<AdminTripPort> = {}) {
  const { api, calls } = fakeApi(role, overrides);
  const page = createElement(Routes, null, createElement(Route, { path: '/trips/:id', element: createElement(TripDetailPage) }));
  const router = createElement(MemoryRouter, { initialEntries: [`/trips/${TRIP_ID}`] }, page);
  view = await render(createElement(ApiProvider, { api, children: createElement(AuthProvider, { children: router }) }));
  return { calls, view };
}

describe('ActiveTripsPage: papel sem acesso', () => {
  for (const role of ['financeiro', 'suporte', 'revisor_documentos'] as const) {
    test(`${role}: nenhum dado de corrida na tela, só o erro de permissão`, async () => {
      const { calls } = await openList(role, { activeTrips: async () => forbidden() });
      assert.equal(calls.activeTrips, 1);
      const text = view!.text();
      assert.equal(text.includes(PASSENGER_ID), false, 'passengerId vazou na tela');
      assert.equal(text.includes(DRIVER_ID), false, 'driverId vazou na tela');
      assert.ok(text.includes(PERMISSION), 'faltou o erro de permissão');
      assert.equal(buttons(view!.container, 'Tentar de novo').length, 0, '403 não deveria oferecer retry');
    });
  }
});

describe('ActiveTripsPage: resposta fora do contrato', () => {
  test('contract_mismatch cai em erro, nunca em tela vazia "de sucesso" nem em "undefined"', async () => {
    await openList('dono', { activeTrips: async () => contractMismatch() });
    const text = view!.text();
    assert.ok(text.includes(CONTRACT), 'faltou a mensagem de incompatibilidade');
    assert.equal(text.includes('undefined'), false, 'vazou "undefined" na tela');
    assert.equal(findAll(view!.container, (el) => el.tagName === 'TABLE').length, 0, 'não deveria haver tabela nenhuma');
    assert.equal(text.includes('Nenhuma corrida em andamento'), false, 'erro não pode se disfarçar de vazio');
  });
});

describe('ActiveTripsPage: 403 tardio (depois de já ter mostrado dado)', () => {
  test('sucesso na carga inicial, 403 na atualização manual: a tabela não pode continuar visível', async () => {
    let calls = 0;
    await openList('dono', {
      activeTrips: async () => {
        calls += 1;
        return calls === 1 ? ok([summary()]) : forbidden();
      },
    });
    assert.ok(view!.text().includes(TRIP_SHORT_ID), 'a primeira carga devia ter aparecido');
    await click(button(view!.container, 'Atualizar'));
    const text = view!.text();
    assert.equal(text.includes(TRIP_SHORT_ID), false, '403 tardio não pode deixar a linha da corrida na tela');
    assert.ok(text.includes(PERMISSION));
  });
});

describe('TripDetailPage: papel sem acesso', () => {
  test('financeiro: nem o resumo nem a linha do tempo aparecem, só o erro de permissão', async () => {
    const { calls } = await openDetail('financeiro', { trip: async () => forbidden() });
    assert.equal(calls.trip, 1);
    const text = view!.text();
    assert.equal(text.includes(PASSENGER_ID), false);
    assert.equal(text.includes(DRIVER_ID), false);
    assert.equal(text.includes('Rua das Dunas'), false, 'endereço de origem vazou');
    assert.ok(text.includes(PERMISSION));
    assert.equal(buttons(view!.container, 'Cancelar corrida').length, 0, 'sem papel não pode nem ver o botão');
  });
});

describe('TripDetailPage: botão de cancelar segue papel + fase (N18)', () => {
  test('operacao + in_progress: botão aparece (N18 permite além de in_progress? aqui testa o caso simples)', async () => {
    await openDetail('operacao', { trip: async () => ok(detail({ status: 'in_progress' })) });
    assert.equal(buttons(view!.container, 'Cancelar corrida').length, 1);
  });

  test('operacao + requested: N18 permite cancelar de QUALQUER fase não terminal, não só in_progress', async () => {
    await openDetail('operacao', { trip: async () => ok(detail({ status: 'requested' })) });
    assert.equal(buttons(view!.container, 'Cancelar corrida').length, 1, 'regressão: botão restrito só a in_progress');
  });

  test('operacao + completed (terminal): botão não aparece', async () => {
    await openDetail('operacao', { trip: async () => ok(detail({ status: 'completed' })) });
    assert.equal(buttons(view!.container, 'Cancelar corrida').length, 0);
  });

  test('dono + in_progress: botão aparece (mesma matriz de papel que a leitura)', async () => {
    await openDetail('dono', { trip: async () => ok(detail({ status: 'in_progress' })) });
    assert.equal(buttons(view!.container, 'Cancelar corrida').length, 1);
  });

  test('financeiro (sem papel de operação) + in_progress: botão não aparece mesmo tendo acesso de leitura', async () => {
    await openDetail('financeiro', { trip: async () => ok(detail({ status: 'in_progress' })) });
    assert.equal(buttons(view!.container, 'Cancelar corrida').length, 0);
  });
});

describe('TripDetailPage: 403 tardio na recarga pós-cancelamento', () => {
  test('cancela com sucesso, mas a recarga seguinte vem 403: a tela descarta tudo (mesmo padrão do D7)', async () => {
    let tripCalls = 0;
    await openDetail('operacao', {
      trip: async () => {
        tripCalls += 1;
        return tripCalls === 1 ? ok(detail({ status: 'in_progress' })) : forbidden();
      },
      cancel: async () => ok({ status: 'cancelled' as const }),
    });
    await click(button(view!.container, 'Cancelar corrida'));
    const textarea = findAll(view!.container, (el) => el.tagName === 'TEXTAREA')[0]!;
    await typeInto(textarea, 'motivo de teste');
    await click(button(view!.container, 'Confirmar cancelamento'));
    const text = view!.text();
    assert.equal(text.includes(PASSENGER_ID), false, '403 na recarga pós-cancelamento não pode deixar dado da corrida visível');
    assert.ok(text.includes(PERMISSION));
  });
});

describe('TripDetailPage: 403 no meio do cancelamento', () => {
  test('cancelar com 403 fecha o diálogo e troca a tela inteira pelo erro de permissão', async () => {
    const { calls } = await openDetail('operacao', { cancel: async () => forbidden() });
    await click(button(view!.container, 'Cancelar corrida'));
    const textarea = findAll(view!.container, (el) => el.tagName === 'TEXTAREA')[0]!;
    await typeInto(textarea, 'motivo de teste');
    await click(button(view!.container, 'Confirmar cancelamento'));
    assert.equal(calls.cancel, 1);
    const text = view!.text();
    assert.ok(text.includes(PERMISSION), 'faltou o erro de permissão depois do 403 no cancelamento');
    assert.equal(findAll(view!.container, (el) => el.getAttribute('role') === 'dialog').length, 0, 'o diálogo de cancelamento ficou aberto');
    assert.equal(text.includes(PASSENGER_ID), false, 'o 403 no cancelamento não pode deixar dado da corrida visível');
  });
});
