/**
 * Modo NATIVO da porta do Google (preview/produção — ver `./googleSignInPortMode.ts`). Fatia L1: "a real fica só
 * como interface" — NENHUMA biblioteca de Credential Manager está instalada ainda (isso é a fatia L0, spike com
 * `react-native-nitro-google-signin`, §4 do plano). `GOOGLE_SIGN_IN_ENABLED` já está desligado fora do modo mock
 * (`src/config/featureFlags.ts`), então o botão não aparece e `signIn` nunca é chamado de verdade numa build que sai
 * do laptop — este arquivo só existe para o `metro.config.js` ter para onde apontar e o TypeScript ter o que resolver.
 *
 * Quando a L0 trocar isto por código de verdade: trocar o corpo de `signIn` pela chamada da biblioteca (que já recebe
 * o `nonce` e devolve o ID token verificável) e então ligar `GOOGLE_SIGN_IN_ENABLED` fora do modo mock.
 */
import type { GoogleSignInPort, GoogleSignInPortModule } from './googleSignInPortMode';

export function createGoogleSignInPort(): GoogleSignInPort {
  return {
    async signIn() {
      throw new Error(
        'googleSignInPort (nativo): a biblioteca do Credential Manager ainda não foi instalada (fatia L0 pendente, ' +
          'docs/plano-login-google.md §4). GOOGLE_SIGN_IN_ENABLED deveria estar desligado nesta build — se chegou ' +
          'aqui, confira src/config/featureFlags.ts.',
      );
    },
  };
}

export const GoogleSignInPickerHost: GoogleSignInPortModule['GoogleSignInPickerHost'] = null;
