/**
 * Modo NATIVO da porta do Google (preview/produção — ver `./googleSignInPortMode.ts`). Fatia L0
 * (`docs/plano-login-google.md` §4/§7): `react-native-nitro-google-signin` (Credential Manager, Android) é a
 * biblioteca de verdade — versão FIXA (`package.json`, sem `^`), conferida (procedência no handoff da L0) antes de
 * instalar. `GOOGLE_SIGN_IN_ENABLED` (`src/config/featureFlags.ts`) só liga este caminho quando
 * `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` está configurada — sem ela, este arquivo nunca é chamado de verdade numa build
 * que sai do laptop.
 *
 * `configure()` é chamado a CADA tentativa (não uma vez só na subida do app): o `nonce` muda a cada toque em
 * "Continuar com o Google" (um novo por `identity.googleNonce()`, consumido uma única vez pelo servidor — §2.1 do
 * plano) e `configure()` só grava estado em memória no módulo nativo, sem custo de rede.
 *
 * Passo a passo (README do pacote, "Usage"): `checkPlayServices()` → `signIn()` (só contas já autorizadas, sem UI
 * se nenhuma) → se não achou, `createAccount()` (mostra TODAS as contas do aparelho). Sem `presentExplicitSignIn()`
 * como 3º passo: `createAccount()` já cobre "nenhuma conta autorizada" mostrando a UI completa; um 3º passo só
 * repetiria a mesma tela.
 *
 * "Sem rede" não precisa de checagem própria aqui para o caso comum (aparelho completamente sem conexão): a
 * PRIMEIRA chamada de rede do fluxo é `identity.googleNonce()` (`GoogleSignInButton.tsx`, antes de abrir o
 * seletor), e isso já cai no `kind: 'network'` que `describeGoogleSignInError` já trata bem. O que resta pra cá é
 * só a perda de conexão NO MEIO do próprio fluxo do Credential Manager — sem código próprio do pacote para isso
 * (`GetCredentialInterruptedException` vira o mesmo `ONE_TAP_START_FAILED` genérico de qualquer outra falha); o
 * mapeamento (`./googleSignInNativeOutcome.ts`) trata essa pista por best-effort, na mensagem.
 *
 * O mapeamento de erro/resposta → `GoogleSignInOutcome` mora em `./googleSignInNativeOutcome.ts` (SEM import de
 * `react-native` nem da biblioteca) porque ESTE arquivo não roda sob `node --import tsx --test`
 * ([[bug_react_native_import_quebra_node_test]]) — só a prova ao vivo (build + aparelho, fatia I1) cobre este
 * arquivo; o mapeamento em si tem teste de verdade (`test/googleSignInNativeOutcome.test.mjs`).
 */
import {
  GoogleOneTapSignIn,
  isCancelledResponse,
  isErrorWithCode,
  isNoSavedCredentialFoundResponse,
  isSuccessResponse,
} from 'react-native-nitro-google-signin';
import type { GoogleSignInOutcome, GoogleSignInPort, GoogleSignInPortModule } from './googleSignInPortMode';
import { outcomeForNativeError, outcomeForNoAccount, outcomeForSuccess, outcomeForUserCancelled } from './googleSignInNativeOutcome';

const WEB_CLIENT_ID = process.env['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID'];

export function createGoogleSignInPort(): GoogleSignInPort {
  return {
    async signIn(nonce): Promise<GoogleSignInOutcome> {
      if (!WEB_CLIENT_ID) {
        // Não deveria acontecer: GOOGLE_SIGN_IN_ENABLED exige esta variável para ligar o botão. Se chegou aqui,
        // alguém chamou a porta direto sem passar pelo flag — avisa alto (bug nosso, não da pessoa usando o app).
        console.error(
          '[google-signin] EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ausente nesta build — GOOGLE_SIGN_IN_ENABLED deveria ' +
            'estar desligado (src/config/featureFlags.ts). Confira o ambiente do perfil.',
        );
        return outcomeForNativeError(undefined, undefined);
      }

      GoogleOneTapSignIn.configure({ webClientId: WEB_CLIENT_ID, nonce });

      try {
        await GoogleOneTapSignIn.checkPlayServices();
      } catch (error) {
        const code = isErrorWithCode(error) ? error.code : undefined;
        if (code !== 'PLAY_SERVICES_NOT_AVAILABLE') {
          console.warn('[google-signin] checkPlayServices falhou', code ?? 'sem código');
        }
        return outcomeForNativeError(code);
      }

      try {
        let response = await GoogleOneTapSignIn.signIn();
        if (isNoSavedCredentialFoundResponse(response)) {
          response = await GoogleOneTapSignIn.createAccount();
        }
        if (isCancelledResponse(response)) return outcomeForUserCancelled();
        if (isSuccessResponse(response)) return outcomeForSuccess(response.data.idToken);
        // Ainda "sem credencial salva" depois do createAccount() (UI com TODAS as contas do aparelho): não há
        // conta Google nenhuma neste aparelho.
        return outcomeForNoAccount();
      } catch (error) {
        const code = isErrorWithCode(error) ? error.code : undefined;
        const message = isErrorWithCode(error) ? error.message : undefined;
        // DEVELOPER_ERROR é bug NOSSO (SHA-1/client ID errado) — log alto para aparecer na revisão (O1), não só
        // mais um aviso perdido no meio dos outros.
        (code === 'DEVELOPER_ERROR' ? console.error : console.warn)(
          '[google-signin] signIn/createAccount falhou',
          code ?? 'sem código',
        );
        return outcomeForNativeError(code, message);
      }
    },
  };
}

export const GoogleSignInPickerHost: GoogleSignInPortModule['GoogleSignInPickerHost'] = null;
