/**
 * Mock da conferência de selfie (`createMockIdentityCheckAdapter`) e o validador de resposta —
 * docs/contrato-foto-motorista.md, "Painel": 403 por papel antes de tudo, `passenger_report` sempre
 * primeiro na fila, visualização auditada antes das URLs (N5), decisão idempotente e `invalid_transition`
 * ao decidir de novo com outra resposta.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createMockIdentityCheckAdapter, type MockIdentityAuditEntry } from '../src/api/identityCheckMock';
import { parseIdentityCheckDecisionResponse, parseIdentityCheckListResponse, parseIdentityCheckViewResponse } from '../src/api/identityCheckResponses';
import type { AdminRole } from '../src/api/types';

const NOW = Date.parse('2027-01-01T12:00:00Z');

function mock(initialRole: AdminRole | null = 'revisor_documentos') {
  let role = initialRole;
  const audit: MockIdentityAuditEntry[] = [];
  const port = createMockIdentityCheckAdapter({ role: () => role, now: () => NOW, delayMs: 0, onAudit: (entry) => audit.push(entry) });
  return { port, audit, setRole: (next: AdminRole | null) => (role = next) };
}

function ok<T>(result: { readonly ok: boolean; readonly data?: T; readonly error?: unknown }): T {
  assert.equal(result.ok, true, `esperava ok, veio ${JSON.stringify(result.error)}`);
  return result.data as T;
}

describe('papéis', () => {
  for (const role of ['suporte', 'financeiro', 'operacao', null] as const) {
    test(`${role ?? 'sem sessão'}: 403 em TODAS as rotas, antes do 404`, async () => {
      const { port, audit } = mock(role);
      const results = await Promise.all([port.list(), port.view('nao-existe'), port.decide('nao-existe', 'match', 'k1')]);
      for (const result of results) assert.deepEqual(result, { ok: false, error: { kind: 'forbidden' } });
      assert.equal(audit.length, 0, '403 não deixa trilha de visualização nem de decisão');
    });
  }

  test('dono e revisor_documentos têm acesso', async () => {
    for (const role of ['dono', 'revisor_documentos'] as const) {
      const { port } = mock(role);
      assert.equal((await port.list()).ok, true);
    }
  });
});

describe('fila', () => {
  test('passenger_report sempre primeiro, mesmo sendo mais nova', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    assert.ok(page.items.length >= 2);
    assert.equal(page.items[0]?.reason, 'passenger_report');
  });

  test('a saída do mock passa pelo validador de resposta', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const parsed = parseIdentityCheckListResponse(page);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
    if (parsed.ok) assert.deepEqual(parsed.value, page);
  });
});

describe('view', () => {
  test('404 para checkId inexistente', async () => {
    const { port } = mock();
    assert.deepEqual(await port.view('nao-existe'), { ok: false, error: { kind: 'not_found' } });
  });

  test('audita a visualização ANTES de devolver as URLs (N5)', async () => {
    const { port, audit } = mock();
    const page = ok(await port.list());
    const checkId = page.items[0]!.checkId;
    const result = ok(await port.view(checkId));
    assert.ok(result.selfieUrl.length > 0);
    assert.ok(result.photoUrl && result.photoUrl.length > 0);
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.action, 'identity_check.view');
    assert.equal(audit[0]?.checkId, checkId);
  });

  test('a saída passa pelo validador', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const result = ok(await port.view(page.items[0]!.checkId));
    const parsed = parseIdentityCheckViewResponse(result);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
  });
});

describe('decide', () => {
  test('match: decide e some da fila', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const checkId = page.items[0]!.checkId;
    const decision = ok(await port.decide(checkId, 'match', 'k1'));
    assert.deepEqual(decision, { checkId, decision: 'match' });
    const after = ok(await port.list());
    assert.equal(after.items.some((item) => item.checkId === checkId), false);
  });

  test('unclear e different_person também saem da fila', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const [first, second] = page.items;
    await port.decide(first!.checkId, 'unclear', 'k1');
    await port.decide(second!.checkId, 'different_person', 'k2');
    const after = ok(await port.list());
    assert.equal(after.items.length, 0);
  });

  test('decidir de novo com OUTRA resposta é invalid_transition', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const checkId = page.items[0]!.checkId;
    await port.decide(checkId, 'match', 'k1');
    const result = await port.decide(checkId, 'different_person', 'k2');
    assert.ok(!result.ok && result.error.kind === 'conflict' && result.error.reason === 'invalid_transition');
  });

  test('mesma chave de idempotência + mesmo corpo devolve a MESMA resposta (retry seguro)', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const checkId = page.items[0]!.checkId;
    const first = ok(await port.decide(checkId, 'match', 'k1'));
    const second = ok(await port.decide(checkId, 'match', 'k1'));
    assert.deepEqual(first, second);
  });

  test('mesma chave com corpo diferente: conflito de idempotência', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const checkId = page.items[0]!.checkId;
    await port.decide(checkId, 'match', 'k1');
    const result = await port.decide(checkId, 'unclear', 'k1');
    assert.ok(!result.ok && result.error.kind === 'conflict' && result.error.reason === 'idempotency_key_reused');
  });

  test('sem Idempotency-Key: erro', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const result = await port.decide(page.items[0]!.checkId, 'match', '');
    assert.equal(result.ok, false);
  });

  test('404 para checkId inexistente', async () => {
    const { port } = mock();
    assert.deepEqual(await port.decide('nao-existe', 'match', 'k1'), { ok: false, error: { kind: 'not_found' } });
  });

  test('a saída passa pelo validador', async () => {
    const { port } = mock();
    const page = ok(await port.list());
    const result = ok(await port.decide(page.items[0]!.checkId, 'match', 'k1'));
    const parsed = parseIdentityCheckDecisionResponse(result);
    assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.reason);
  });
});

describe('validador: falha fechada', () => {
  test('resposta não objeto é rejeitada', () => {
    assert.equal(parseIdentityCheckListResponse('nada').ok, false);
    assert.equal(parseIdentityCheckListResponse(null).ok, false);
  });

  test('"items" ausente ou não lista é rejeitado', () => {
    assert.equal(parseIdentityCheckListResponse({}).ok, false);
    assert.equal(parseIdentityCheckListResponse({ items: 'nao-e-lista' }).ok, false);
  });

  test('reason desconhecido é rejeitado', () => {
    const parsed = parseIdentityCheckListResponse({
      items: [{ checkId: 'c1', driverId: 'd1', driverName: 'Ana', reason: 'outro', submittedAt: new Date(NOW).toISOString() }],
    });
    assert.equal(parsed.ok, false);
  });

  test('view sem photoUrl (campo ausente, não null) é rejeitado', () => {
    assert.equal(parseIdentityCheckViewResponse({ selfieUrl: 'https://x.invalid/a', expiresAt: new Date(NOW).toISOString() }).ok, false);
  });

  test('view com photoUrl null é aceito', () => {
    const parsed = parseIdentityCheckViewResponse({ selfieUrl: 'https://x.invalid/a', photoUrl: null, expiresAt: new Date(NOW).toISOString() });
    assert.equal(parsed.ok, true);
  });

  test('decision desconhecida é rejeitada', () => {
    assert.equal(parseIdentityCheckDecisionResponse({ checkId: 'c1', decision: 'talvez' }).ok, false);
  });
});
