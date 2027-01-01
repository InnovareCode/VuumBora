import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildChecklist, checklistProgress, itemStateLabel, shortStatusLabel } from '../src/onboarding/verificationModel.ts';

const TODAY = '2027-01-01';
const approved = (expiresOn, status = 'approved') => ({
  status: 'approved',
  onboarding: { profileSubmitted: true, vehicleRegistered: true },
  requirements: [{ typeCode: 'cnh', label: 'CNH', required: true, hasExpiry: true, document: { id: 'd', status, ...(expiresOn ? { expiresOn } : {}) } }],
});
const cnh = (verification) => buildChecklist(verification, TODAY).find((item) => item.key === 'cnh');

test('renovação abre 30 dias antes do vencimento, inclusive no último dia, e não conta como pendência', () => {
  for (const [expiresOn, renewable] of [['2027-02-01', false], ['2027-01-31', true], ['2027-01-01', true], [undefined, false]]) {
    assert.equal(cnh(approved(expiresOn)).renewable, renewable, String(expiresOn));
  }
  const near = approved('2027-01-20');
  assert.equal(itemStateLabel(cnh(near)), 'Vence em 20/01/2027');
  assert.equal(shortStatusLabel(near, TODAY), 'Documento perto de vencer');
  assert.equal(checklistProgress(buildChecklist(near, TODAY)).pending, 0);
});

test('vencido pede envio como vencido, e renovação já enviada espera a análise', () => {
  assert.deepEqual([cnh(approved('2026-12-31')).state, cnh(approved('2026-12-31')).renewable], ['expired', false]);
  assert.deepEqual([cnh(approved(undefined, 'submitted')).state, cnh(approved(undefined, 'submitted')).renewable], ['submitted', false]);
});
