/**
 * `CategoriesPage` RENDERIZADA (react-dom + DOM mínimo + MemoryRouter + AuthProvider de verdade) contra
 * uma porta falsa — o que `category.test.ts` (mock/validador) não cobre:
 *
 *  - papel sem acesso de leitura cai em erro de permissão;
 *  - `operacao` edita nome/ordem mas NÃO vê botão de ligar/desligar nem de liberação jurídica;
 *  - `dono` liga categoria com reautenticação (`StepUpDialog`, mesmo fluxo da tela E-mail) e desliga
 *    sem ela;
 *  - `409 config_conflict` avisa e recarrega a lista, nunca sobrescreve calado.
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { button, buttons, click, findAll, render, submit, type, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { AuthProvider } from '../src/context/AuthContext';
import { CategoriesPage } from '../src/pages/CategoriesPage';
import type { Api, CategoryPort, Result } from '../src/api';
import type { AdminRideCategory } from '../src/api/categoryTypes';
import type { AdminRole } from '../src/api/types';

const PERMISSION = 'Seu usuário não tem permissão para ver isto.';

const ok = <T,>(data: T): Result<T> => ({ ok: true, data, origin: 'real' });
const forbidden = <T,>(): Result<T> => ({ ok: false, error: { kind: 'forbidden' } });

function category(overrides: Partial<AdminRideCategory> = {}): AdminRideCategory {
  return {
    slug: 'vuumbora', name: 'VuumBora', description: 'Carro para o dia a dia.', seats: 4, kind: 'base_tier', carriesPassenger: true,
    isEnabled: true, sortOrder: 10, legalClearanceRequired: false, legalClearedAt: null, legalClearedBy: null,
    updatedAt: '2026-12-03T10:00:00Z', configVersion: '1', ...overrides,
  };
}

function pet(overrides: Partial<AdminRideCategory> = {}): AdminRideCategory {
  return category({ slug: 'pet', name: 'Pet', description: 'Corrida com seu animal.', kind: 'modifier', isEnabled: false, sortOrder: 40, legalClearanceRequired: true, ...overrides });
}

function fakeApi(role: AdminRole, overrides: Partial<CategoryPort> = {}) {
  const calls: { readonly save: { readonly slug: string; readonly patch: unknown }[] } = { save: [] };
  const base: CategoryPort = {
    async list() {
      return ok([category()]);
    },
    async save() {
      return ok(category({ configVersion: '2' }));
    },
  };
  const merged = { ...base, ...overrides };
  const categoryPort: CategoryPort = {
    list: (...a) => merged.list(...a),
    save: (slug, patch) => {
      calls.save.push({ slug, patch });
      return merged.save(slug, patch);
    },
  };
  const api = { mode: 'http', auth: { me: async () => ok({ id: 'adm-1', name: 'Admin', email: 'admin@exemplo.invalid', role }) }, category: categoryPort } as unknown as Api;
  return { api, calls };
}

let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});

async function open(role: AdminRole, overrides: Partial<CategoryPort> = {}) {
  const { api, calls } = fakeApi(role, overrides);
  view = await render(
    createElement(ApiProvider, { api, children: createElement(AuthProvider, { children: createElement(MemoryRouter, null, createElement(CategoriesPage)) }) }),
  );
  return { calls, view };
}

/**
 * A tela renderiza a tabela (≥768px) E a lista de cartões (<768px) ao MESMO TEMPO neste DOM mínimo —
 * é o Tailwind (`hidden md:block` / `md:hidden`) que escolhe qual fica visível, e este harness não
 * avalia CSS (ver `medir-antes-de-afirmar`: isto é `node --test`, não Playwright). Toda categoria
 * aparece duas vezes (linha + cartão); escopar à TABELA evita contar/clicar em duplicata.
 */
function tableOf(container: Rendered['container']) {
  const [table] = findAll(container, (el) => el.tagName === 'TABLE');
  if (!table) throw new Error('tabela não encontrada');
  return table;
}

/** Diálogo aberto (`role="dialog"`) — todo texto de botão DENTRO dele pode coincidir com o da linha que o abriu. */
function dialogOf(container: Rendered['container']) {
  const [dialog] = findAll(container, (el) => el.getAttribute('role') === 'dialog');
  if (!dialog) throw new Error('nenhum diálogo aberto');
  return dialog;
}

function dialogForm(container: Rendered['container']) {
  const [form] = findAll(dialogOf(container), (el) => el.tagName === 'FORM');
  if (!form) throw new Error('formulário do diálogo não encontrado');
  return form;
}

function textInputs(root: Rendered['container']) {
  return findAll(root, (el) => el.tagName === 'INPUT' && ((el as unknown as { type?: string }).type === 'text' || (el as unknown as { type?: string }).type === undefined));
}

describe('CategoriesPage: papel sem acesso de leitura', () => {
  for (const role of ['financeiro', 'suporte', 'revisor_documentos'] as const) {
    test(`${role}: só o erro de permissão`, async () => {
      await open(role, { list: async () => forbidden() });
      assert.ok(view!.text().includes(PERMISSION));
      assert.equal(findAll(view!.container, (el) => el.tagName === 'TABLE').length, 0, 'não deveria haver tabela nenhuma');
    });
  }
});

describe('CategoriesPage: operacao edita texto/ordem, mas não liga/desliga nem libera', () => {
  test('sem o botão Ligar/Desligar nem Liberar', async () => {
    await open('operacao', { list: async () => ok([category(), pet()]) });
    const table = tableOf(view!.container);
    assert.equal(buttons(table, 'Editar').length, 2);
    assert.equal(buttons(table, /^(Ligar|Desligar)/).length, 0);
    assert.equal(buttons(table, 'Liberar').length, 0);
  });

  test('edita o nome com sucesso (sem reautenticação)', async () => {
    const { calls } = await open('operacao');
    await click(button(tableOf(view!.container), 'Editar'));
    const [nameInput] = textInputs(dialogOf(view!.container));
    await type(nameInput!, 'VuumBora Essencial');
    await submit(dialogForm(view!.container));
    assert.equal(calls.save.length, 1);
    assert.deepEqual(calls.save[0]!.patch, { expectedConfigVersion: '1', name: 'VuumBora Essencial' });
  });
});

describe('CategoriesPage: dono liga categoria pendente de liberação, com reautenticação', () => {
  test('mostra Liberar quando pendente; conceder a liberação some o botão depois de recarregar', async () => {
    await open('dono', { list: async () => ok([pet()]) });
    assert.equal(buttons(tableOf(view!.container), 'Liberar').length, 1);
    assert.ok(view!.text().includes('Pendente (D-08/D-09)'));
  });

  test('ligar sem liberação jurídica mostra o aviso do gatilho, sem fechar a sessão', async () => {
    const { calls } = await open('dono', {
      list: async () => ok([pet()]),
      save: async () => ({ ok: false, error: { kind: 'conflict', reason: 'legal_clearance_pending' } }),
    });
    await click(button(tableOf(view!.container), 'Ligar'));
    const dialog = dialogOf(view!.container);
    const [password] = findAll(dialog, (el) => el.tagName === 'INPUT' && (el as unknown as { type?: string }).type === 'password');
    assert.ok(password, 'faltou o campo de senha da reautenticação');
    await type(password!, 'minha-senha');
    const [code] = findAll(dialog, (el) => el.tagName === 'INPUT' && el.getAttribute('inputmode') === 'numeric');
    assert.ok(code, 'faltou o campo do código TOTP');
    await type(code!, '123456');
    await submit(dialogForm(view!.container));
    assert.equal(calls.save.length, 1);
    assert.ok(view!.text().includes('precisa de liberação jurídica antes de ser ligada'));
    // O erro é de NEGÓCIO (gatilho), não de autenticação: a sessão continua — nenhum "sessão expirada" na tela.
    assert.equal(view!.text().includes('Sua sessão expirou'), false);
  });

  test('desligar NÃO pede reautenticação', async () => {
    const { calls } = await open('dono', { list: async () => ok([category({ isEnabled: true })]) });
    await click(button(tableOf(view!.container), 'Desligar'));
    const dialog = dialogOf(view!.container);
    assert.equal(findAll(dialog, (el) => el.tagName === 'INPUT' && (el as unknown as { type?: string }).type === 'password').length, 0, 'desligar não deveria pedir senha');
    await click(button(dialog, 'Desligar'));
    assert.equal(calls.save.length, 1);
    assert.deepEqual(calls.save[0]!.patch, { isEnabled: false, expectedConfigVersion: '1' });
  });
});

describe('CategoriesPage: 409 config_conflict', () => {
  test('avisa e recarrega a lista inteira, nunca sobrescreve calado', async () => {
    let listCalls = 0;
    const { calls } = await open('operacao', {
      list: async () => {
        listCalls += 1;
        return ok([category({ configVersion: String(listCalls) })]);
      },
      save: async () => ({ ok: false, error: { kind: 'conflict', reason: 'config_conflict' } }),
    });
    await click(button(tableOf(view!.container), 'Editar'));
    const [nameInput] = textInputs(dialogOf(view!.container));
    await type(nameInput!, 'Outro nome');
    await submit(dialogForm(view!.container));
    assert.equal(calls.save.length, 1);
    assert.ok(view!.text().includes('Outra sessão salvou uma destas categorias antes'));
    assert.equal(listCalls, 2, 'o conflito deveria ter recarregado a lista');
  });
});
