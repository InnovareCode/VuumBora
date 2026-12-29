/**
 * `PrivacyRequestDetailPage` RENDERIZADA (react-dom + DOM mínimo + MemoryRouter + AuthProvider de
 * verdade) — fase L7 (art. 20). Não há cobertura nenhuma desta página hoje (só os diálogos isolados, em
 * `privacy.test.ts`/`linkRiskCaseDialog.test.ts`); esta fatia fecha o que o Atlas pediu para verificar:
 * o link "Abrir caso" só aparece para quem `canManageRiskCases` (dono/operação) — `suporte`, que também
 * liga o pedido ao caso (mesma matriz de `/subject`, L1), NUNCA vê o link para abrir o caso em si, e não
 * pode ficar sem explicação nenhuma do porquê o código aparece sem um jeito de abrir (PG-53: nunca
 * esconder com uma dica que minta sobre quem pode).
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { buttons, findAll, render, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { AuthProvider } from '../src/context/AuthContext';
import { PrivacyRequestDetailPage } from '../src/pages/PrivacyRequestDetailPage';
import type { Api, AdminRole, PrivacyRequestDetail, Result } from '../src/api';

const ok = <T,>(data: T): Result<T> => ({ ok: true, data, origin: 'real' });

function detail(overrides: Partial<PrivacyRequestDetail> = {}): PrivacyRequestDetail {
  return {
    id: 'req-1', protocol: 'LGPD-2026-000001', type: 'automated_review', channel: 'email', subjectKind: 'account',
    identityStatus: 'pending', identityMethod: null, status: 'received', receivedAt: '2026-12-01T00:00:00.000Z',
    dueAt: '2026-12-16T00:00:00.000Z', deadlineDaysApplied: 15, dueStatus: 'on_time', riskCaseId: 'case-abc-123',
    version: 3, createdAt: '2026-12-01T00:00:00.000Z', requesterEmail: 'titular@example.com', description: null, events: [],
    ...overrides,
  };
}

let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});

async function openPage(role: AdminRole, overrides: Partial<PrivacyRequestDetail> = {}) {
  const api = {
    mode: 'http',
    auth: { me: async () => ok({ id: 'adm-1', name: 'Admin', email: 'admin@exemplo.invalid', role }) },
    privacy: { request: async () => ok(detail(overrides)) },
  } as unknown as Api;
  const page = createElement(Routes, null, createElement(Route, { path: '/privacy/requests/:id', element: createElement(PrivacyRequestDetailPage) }));
  const router = createElement(MemoryRouter, { initialEntries: ['/privacy/requests/req-1'] }, page);
  view = await render(createElement(ApiProvider, { api, children: createElement(AuthProvider, { children: router }) }));
  return view;
}

/** Devolve a CONTAGEM, nunca o elemento: `assert.equal(elemento, undefined)` manda o node:assert formatar
 * a árvore do miniDom inteira (circular: pai↔filho) no diff do erro — já travou uma rodada local (20GB). */
function abrirCasoLinkCount(v: Rendered): number {
  return findAll(v.container, (el) => el.tagName === 'A' && el.textContent.includes('Abrir caso')).length;
}

describe('PrivacyRequestDetailPage: link "Abrir caso" (art. 20) só para quem lê casos do antifraude', () => {
  for (const role of ['dono', 'operacao'] as const) {
    test(`${role}: vê o link "Abrir caso" e o código do caso`, async () => {
      const v = await openPage(role);
      assert.ok(v.text().includes('case-abc-123'), 'o código do caso fica à vista de qualquer papel que leia a fila LGPD');
      assert.equal(abrirCasoLinkCount(v), 1, `${role} tem acesso a /risk-cases e devia ver o atalho`);
    });
  }

  for (const role of ['suporte', 'revisor_documentos', 'financeiro'] as const) {
    test(`${role}: vê o código do caso mas NÃO vê o link "Abrir caso" (sem acesso à fila do antifraude)`, async () => {
      const v = await openPage(role);
      assert.ok(v.text().includes('case-abc-123'), 'o vínculo em si não é segredo — só o atalho para o caso é que exige outro papel');
      assert.equal(abrirCasoLinkCount(v), 0, `${role} não lê /risk-cases; o link não pode aparecer (levaria a um 403 na próxima tela)`);
    });
  }

  test('sem vínculo ainda: nenhum papel vê "Abrir caso" (não há caso para abrir) — aparece "Vincular ao caso"', async () => {
    const v = await openPage('dono', { riskCaseId: null });
    assert.equal(abrirCasoLinkCount(v), 0);
    assert.equal(buttons(v.container, 'Vincular ao caso').length, 1);
  });

  test('pedido não é automated_review: a seção inteira de caso do antifraude não aparece, para nenhum papel', async () => {
    const v = await openPage('dono', { type: 'access', riskCaseId: null });
    assert.equal(v.text().includes('Caso do antifraude'), false);
  });
});
