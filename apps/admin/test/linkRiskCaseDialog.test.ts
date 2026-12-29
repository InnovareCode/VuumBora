/**
 * `LinkRiskCaseDialog` RENDERIZADO (react-dom + DOM mínimo) contra uma porta falsa: qual erro fica no
 * diálogo (o código está errado) e qual sobe para a página (o pedido mudou e precisa recarregar).
 */
import './helpers/miniDom';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createElement } from 'react';
import { button, click, findAll, render, type as typeInto, type Rendered } from './helpers/render';
import { ApiProvider } from '../src/context/ApiContext';
import { LinkRiskCaseDialog } from '../src/components/privacy/LinkRiskCaseDialog';
import type { Api, ApiError, PrivacyRequestDetail, Result } from '../src/api';

let view: Rendered | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});

async function submit(result: Result<PrivacyRequestDetail>) {
  const seen = { linked: 0, forbidden: 0, conflicts: [] as string[], inputs: [] as unknown[] };
  const api = {
    mode: 'http',
    privacy: {
      linkRiskCase: async (id: string, input: unknown) => {
        seen.inputs.push([id, input]);
        return result;
      },
    },
  } as unknown as Api;
  view = await render(
    createElement(ApiProvider, {
      api,
      children: createElement(LinkRiskCaseDialog, {
        requestId: 'r1',
        expectedVersion: 4,
        onLinked: () => (seen.linked += 1),
        onForbidden: () => (seen.forbidden += 1),
        onConflict: (message: string) => seen.conflicts.push(message),
        onClose: () => {},
      }),
    }),
  );
  await typeInto(findAll(view.container, (el) => el.tagName === 'INPUT')[0]!, ' caso-x ');
  await click(button(view.container, 'Vincular'));
  return seen;
}
const failure = (error: ApiError): Result<PrivacyRequestDetail> => ({ ok: false, error });

describe('LinkRiskCaseDialog', () => {
  test('envia o código aparado com a versão recebida e avisa quem chamou', async () => {
    const seen = await submit({ ok: true, data: {} as PrivacyRequestDetail, origin: 'mock' });
    assert.deepEqual(seen.inputs, [['r1', { riskCaseId: 'caso-x', expectedVersion: 4 }]]);
    assert.equal(seen.linked, 1);
  });

  test('caso de outra conta: explica no próprio diálogo, sem recarregar', async () => {
    const seen = await submit(failure({ kind: 'conflict', reason: 'subject_mismatch' }));
    assert.ok(view!.text().includes('Este caso é de outra conta.'));
    assert.deepEqual(seen.conflicts, []);
  });

  test('caso inexistente e código incompleto: mensagem no diálogo', async () => {
    await submit(failure({ kind: 'privacy_risk_case_not_found' }));
    assert.ok(view!.text().includes('Nenhum caso com este código.'));
    await view!.unmount();
    await submit(failure({ kind: 'validation', fields: { riskCaseId: 'Cole o código completo' } }));
    assert.ok(view!.text().includes('Cole o código completo'));
  });

  test('o pedido mudou: a mensagem sobe para a página, que recarrega', async () => {
    const seen = await submit(failure({ kind: 'conflict', reason: 'request_conflict' }));
    assert.deepEqual(seen.conflicts, ['Outra pessoa já alterou este pedido. Recarregue e tente novamente.']);
  });

  test('403 sai do diálogo', async () => {
    assert.equal((await submit(failure({ kind: 'forbidden' }))).forbidden, 1);
  });
});
