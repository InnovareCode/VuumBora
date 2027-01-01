// Estado do fluxo do login com Google (`src/auth/googleAuthFlowStore.ts`, fatia L1) viaja entre o botão e as telas
// "Falta pouco"/"Você já tem conta" só pela memória (nunca disco/URL). Prova as 3 regras que o comentário do
// arquivo promete: os dois caminhos nunca coexistem, e `clear()` é a única forma de zerar os dois.
// Roda com: npm test --workspace=apps/passenger (node --import tsx --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useGoogleAuthFlowStore } from '../src/auth/googleAuthFlowStore.ts';

const signUpOutcome = {
  status: 'signup_required',
  signupTicket: 'ticket-signup-1',
  signupTicketExpiresAt: '2026-12-30T12:00:00.000Z',
  profile: { fullName: 'Ana Oliveira', email: 'ana.mock@gmail.com' },
};

const linkOutcome = {
  status: 'link_required',
  linkTicket: 'ticket-link-1',
  linkTicketExpiresAt: '2026-12-30T12:00:00.000Z',
  email: 'carlos.mock@gmail.com',
};

function reset() {
  useGoogleAuthFlowStore.getState().clear();
}

test('estado inicial: nenhum dos dois fluxos', () => {
  reset();
  const state = useGoogleAuthFlowStore.getState();
  assert.equal(state.signUp, null);
  assert.equal(state.link, null);
});

test('startSignUp guarda o ticket de cadastro e nunca deixa um vínculo pendurado junto', () => {
  reset();
  useGoogleAuthFlowStore.getState().startLink(linkOutcome); // começa com link, pra provar que signUp o derruba
  useGoogleAuthFlowStore.getState().startSignUp(signUpOutcome);
  const state = useGoogleAuthFlowStore.getState();
  assert.deepEqual(state.signUp, signUpOutcome);
  assert.equal(state.link, null, 'startSignUp não pode deixar um link_required antigo pendurado');
});

test('startLink guarda o ticket de vínculo e nunca deixa um cadastro pendurado junto', () => {
  reset();
  useGoogleAuthFlowStore.getState().startSignUp(signUpOutcome);
  useGoogleAuthFlowStore.getState().startLink(linkOutcome);
  const state = useGoogleAuthFlowStore.getState();
  assert.deepEqual(state.link, linkOutcome);
  assert.equal(state.signUp, null, 'startLink não pode deixar um signup_required antigo pendurado');
});

test('clear() zera os dois de uma vez (erro FATAL: ticket_invalid ou corrida de email_taken)', () => {
  reset();
  useGoogleAuthFlowStore.getState().startSignUp(signUpOutcome);
  useGoogleAuthFlowStore.getState().clear();
  const afterSignUpClear = useGoogleAuthFlowStore.getState();
  assert.equal(afterSignUpClear.signUp, null);
  assert.equal(afterSignUpClear.link, null);

  useGoogleAuthFlowStore.getState().startLink(linkOutcome);
  useGoogleAuthFlowStore.getState().clear();
  const afterLinkClear = useGoogleAuthFlowStore.getState();
  assert.equal(afterLinkClear.signUp, null);
  assert.equal(afterLinkClear.link, null);
});

test('startSignUp chamado duas vezes seguidas substitui o ticket anterior (recomeçar pelo Google não acumula)', () => {
  reset();
  useGoogleAuthFlowStore.getState().startSignUp(signUpOutcome);
  const outroTicket = { ...signUpOutcome, signupTicket: 'ticket-signup-2' };
  useGoogleAuthFlowStore.getState().startSignUp(outroTicket);
  assert.equal(useGoogleAuthFlowStore.getState().signUp.signupTicket, 'ticket-signup-2');
});
