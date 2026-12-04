/**
 * `DispatchSettingsPage` RENDERIZADA (react-dom + DOM mínimo + MemoryRouter + AuthProvider de verdade)
 * contra uma porta falsa — o que `dispatchSettings.test.ts` (mock/validador) não cobre:
 *
 *  - papel sem acesso cai em erro de permissão, nunca mostra campo nenhum;
 *  - salvar manda só os campos que mudaram, junto com `expectedConfigVersion`;
 *  - `409 config_conflict` mostra o aviso de recarregar e NUNCA sobrescreve calado — "Recarregar" busca
 *    de novo o servidor.
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { button, click, findAll, render, submit, type, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { AuthProvider } from '../src/context/AuthContext';
import { DispatchSettingsPage } from '../src/pages/DispatchSettingsPage';
import type { Api, DispatchSettingsPort, Result } from '../src/api';
import type { AdminDispatchSettings } from '../src/api/dispatchSettingsTypes';
import type { AdminRole } from '../src/api/types';

const PERMISSION = 'Seu usuário não tem permissão para ver isto.';

const ok = <T,>(data: T): Result<T> => ({ ok: true, data, origin: 'real' });
const forbidden = <T,>(): Result<T> => ({ ok: false, error: { kind: 'forbidden' } });

function settings(overrides: Partial<AdminDispatchSettings> = {}): AdminDispatchSettings {
  return {
    cityCode: 'natal', offerTtlSeconds: 15, searchTimeoutSeconds: 90, initialRadiusKm: 2, maxRadiusKm: 6, supplyRadiusKm: 4,
    supplyHighMinDrivers: 3, supplyEtaRangeWidthS: 180, favoriteMaxEtaS: 600, favoriteMaxMultiple: 2, missedOffersThreshold: 2,
    candidateLimit: 10, quoteTtlSeconds: 300, updatedAt: '2026-12-03T10:00:00Z', updatedBy: null, configVersion: '1',
    ...overrides,
  };
}

function fakeApi(role: AdminRole, overrides: Partial<DispatchSettingsPort> = {}) {
  const calls: { readonly save: { readonly cityCode: string; readonly patch: unknown }[] } = { save: [] };
  const base: DispatchSettingsPort = {
    async get() {
      return ok(settings());
    },
    async save() {
      return ok(settings({ configVersion: '2' }));
    },
  };
  const merged = { ...base, ...overrides };
  const dispatchSettings: DispatchSettingsPort = {
    get: (...a) => merged.get(...a),
    save: (cityCode, patch) => {
      calls.save.push({ cityCode, patch });
      return merged.save(cityCode, patch);
    },
  };
  const api = { mode: 'http', auth: { me: async () => ok({ id: 'adm-1', name: 'Admin', email: 'admin@exemplo.invalid', role }) }, dispatchSettings } as unknown as Api;
  return { api, calls };
}

let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});

async function open(role: AdminRole, overrides: Partial<DispatchSettingsPort> = {}) {
  const { api, calls } = fakeApi(role, overrides);
  view = await render(
    createElement(ApiProvider, { api, children: createElement(AuthProvider, { children: createElement(MemoryRouter, null, createElement(DispatchSettingsPage)) }) }),
  );
  return { calls, view };
}

/** A tela tem DOIS `<form>` (o seletor de cidade e o formulário de configuração) — este é o segundo. */
function settingsForm(container: Rendered['container']) {
  const forms = findAll(container, (el) => el.tagName === 'FORM');
  const target = forms.find((form) => findAll(form, (el) => el.tagName === 'INPUT' && (el as unknown as { type?: string }).type === 'number').length > 0);
  if (!target) throw new Error('formulário de configuração não encontrado');
  return target;
}

function numberInputs(container: Rendered['container']) {
  // `type="number"` chega ao react-dom como PROPRIEDADE do nó (`node.type = …`), não via `setAttribute` —
  // `getAttribute('type')` neste DOM mínimo sempre devolve `null` para `<input>` (achado medido, não suposto).
  return findAll(container, (el) => el.tagName === 'INPUT' && (el as unknown as { type?: string }).type === 'number');
}

describe('DispatchSettingsPage: papel sem acesso', () => {
  for (const role of ['financeiro', 'suporte', 'revisor_documentos'] as const) {
    test(`${role}: só o erro de permissão, nenhum campo numérico`, async () => {
      await open(role, { get: async () => forbidden() });
      assert.ok(view!.text().includes(PERMISSION));
      assert.equal(numberInputs(view!.container).length, 0);
    });
  }
});

describe('DispatchSettingsPage: caminho feliz', () => {
  test('mostra os campos carregados e o botão Salvar começa desabilitado (nada mudou ainda)', async () => {
    await open('operacao');
    const inputs = numberInputs(view!.container);
    assert.ok(inputs.length >= 12, 'faltaram campos de despacho');
    const saveButton = button(view!.container, 'Salvar');
    assert.equal(saveButton.getAttribute('aria-disabled'), 'true');
  });

  test('editar um campo manda SÓ ele (e expectedConfigVersion) no patch', async () => {
    const { calls } = await open('dono');
    const offerTtl = numberInputs(view!.container)[0]!;
    await type(offerTtl, '30');
    await submit(settingsForm(view!.container));
    assert.equal(calls.save.length, 1);
    assert.deepEqual(calls.save[0]!.patch, { offerTtlSeconds: 30, expectedConfigVersion: '1' });
    assert.ok(view!.text().includes('Configuração salva.'));
  });
});

describe('DispatchSettingsPage: 409 config_conflict', () => {
  test('mostra o aviso de recarregar e nunca sobrescreve calado; "Recarregar" busca o servidor de novo', async () => {
    let getCalls = 0;
    const { calls } = await open('dono', {
      get: async () => {
        getCalls += 1;
        return ok(settings({ configVersion: String(getCalls) }));
      },
      save: async () => ({ ok: false, error: { kind: 'conflict', reason: 'config_conflict' } }),
    });
    const offerTtl = numberInputs(view!.container)[0]!;
    await type(offerTtl, '45');
    await submit(settingsForm(view!.container));
    assert.ok(view!.text().includes('Outra sessão salvou esta configuração antes'));
    assert.equal(calls.save.length, 1);

    await click(button(view!.container, 'Recarregar'));
    assert.equal(getCalls, 2, '"Recarregar" deveria buscar o servidor de novo');
  });
});
