/**
 * Estado que VIAJA entre o botão "Continuar com o Google" e as telas "Falta pouco"/"Você já tem conta" (fatia L1,
 * `docs/plano-login-google.md`). Mesmo motivo de `src/identity/authFlowStore.ts`: em memória, nunca em disco nem na
 * URL — o ticket é de uso único e de vida curta (15 min), e o e-mail é dado pessoal.
 *
 * Os tickets SOBREVIVEM a um erro corrigível (telefone/data/aceite no `complete`, senha errada no `link`): a tela
 * reenvia o MESMO ticket guardado aqui, sem voltar ao botão do Google. Só um erro FATAL (`ticket_invalid`, ou a
 * corrida rara de `email_taken` no `complete`) limpa o estado e manda a pessoa clicar em "Continuar com o Google"
 * de novo — por isso `clear()` existe separado de qualquer envio.
 */
import { create } from 'zustand';
import type { GoogleSignInOutcome } from '@vuumbora/api-client/identity';

type SignUpOutcome = Extract<GoogleSignInOutcome, { readonly status: 'signup_required' }>;
type LinkOutcome = Extract<GoogleSignInOutcome, { readonly status: 'link_required' }>;

interface GoogleAuthFlowState {
  readonly signUp: SignUpOutcome | null;
  readonly link: LinkOutcome | null;

  startSignUp(outcome: SignUpOutcome): void;
  startLink(outcome: LinkOutcome): void;
  /** Ticket morreu (`ticket_invalid`) ou corrida (`email_taken`): a pessoa tem de clicar no Google de novo. */
  clear(): void;
}

export const useGoogleAuthFlowStore = create<GoogleAuthFlowState>((set) => ({
  signUp: null,
  link: null,

  startSignUp: (outcome) => set({ signUp: outcome, link: null }),
  startLink: (outcome) => set({ link: outcome, signUp: null }),
  clear: () => set({ signUp: null, link: null }),
}));
