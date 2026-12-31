/**
 * Contrato de MODO da porta do seletor de contas do Google (fatia L1, `docs/plano-login-google.md`) + stub que o
 * bundler NUNCA deveria realmente carregar — MESMO desenho de `src/identity/mode.ts` (ver lá o porquê de ser troca de
 * MÓDULO, não um `if` em runtime).
 *
 * `googleSignInPort.ts` importa `./googleSignInPortMode`, e o `metro.config.js` deste app intercepta esse pedido
 * específico e o redireciona para `./googleSignInPortMode.mock` (desenvolvimento) ou `./googleSignInPortMode.native`
 * (preview/produção) — nunca os dois. Hoje só o MOCK existe de verdade: a fatia L0 (spike com
 * `react-native-nitro-google-signin`, §4 do plano) ainda não rodou, então `googleSignInPortMode.native.ts` é só a
 * INTERFACE (lança ao ser chamado) — "NÃO instale biblioteca nativa nesta fatia" (escopo da L1). Isso é seguro porque
 * `GOOGLE_SIGN_IN_ENABLED` (`src/config/featureFlags.ts`) já está desligado fora do modo mock: o botão não aparece,
 * então a porta nativa nunca é chamada de verdade.
 */

/**
 * O que o seletor do Android devolve (ou o mock que o substitui). `idToken` é o JWT assinado pelo Google no caminho
 * real; no mock é o JSON cru que `createMockIdentityApi` entende (ver o comentário do topo de
 * `packages/api-client/src/identity/mock-adapter.ts`) — a porta nunca interpreta o conteúdo, só o repassa.
 */
export type GoogleSignInOutcome =
  | { readonly status: 'success'; readonly idToken: string }
  /** A pessoa fechou o seletor sem escolher conta: a tela volta para onde estava, sem aviso (seção 1 do plano). */
  | { readonly status: 'cancelled' }
  /** Nenhuma conta Google no aparelho. No real, o próprio Android oferece adicionar uma; o mock só avisa. */
  | { readonly status: 'no_account' };

export interface GoogleSignInPort {
  /**
   * Abre o seletor de contas do Android e devolve o resultado. `nonce` é o que `identity.googleNonce()` emitiu — vai
   * dentro do `idToken` (claim `nonce`) para o servidor (ou o mock) amarrar a resposta ao desafio certo.
   */
  signIn(nonce: string): Promise<GoogleSignInOutcome>;
}

/** Cada módulo de modo (`.mock`/`.native`) exporta isto: a porta pronta +, só no mock, o componente que mostra o escolhedor. */
export interface GoogleSignInPortModule {
  createGoogleSignInPort(): GoogleSignInPort;
  /**
   * Componente a montar uma vez na raiz do app (ver `app/_layout.tsx`) para o MOCK poder mostrar o escolhedor de
   * contas simulado. `null` no modo nativo: o seletor de verdade é da própria Credential Manager, sem UI nossa.
   */
  readonly GoogleSignInPickerHost: unknown;
}

export function createGoogleSignInPort(): GoogleSignInPort {
  throw new Error(
    'src/auth/googleSignInPortMode.ts foi carregado diretamente — o metro.config.js deveria ter redirecionado ' +
      '"./googleSignInPortMode" para "./googleSignInPortMode.mock" ou "./googleSignInPortMode.native" antes de ' +
      'chegar aqui. Confira o resolver de `GOOGLE_SIGNIN_MODULE_SPECIFIER` no metro.config.js deste app.',
  );
}

export const GoogleSignInPickerHost: unknown = null;
