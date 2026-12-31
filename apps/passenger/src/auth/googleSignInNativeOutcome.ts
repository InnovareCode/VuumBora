/**
 * Mapeamento PURO (sem import de `react-native` nem de `react-native-nitro-google-signin`) de resposta/erro do
 * Credential Manager para `GoogleSignInOutcome` — separado de `googleSignInPortMode.native.ts` só para isto rodar
 * sob `node --import tsx --test`: um arquivo que importa `react-native` (ou algo que importa) não roda nesse
 * ambiente ([[bug_react_native_import_quebra_node_test]]). `test/googleSignInNativeOutcome.test.mjs` prova este
 * arquivo; `googleSignInPortMode.native.ts` só é provado ao vivo (build + aparelho, fatia I1).
 */
import type { GoogleSignInOutcome } from './googleSignInPortMode';

export function outcomeForSuccess(idToken: string): GoogleSignInOutcome {
  return { status: 'success', idToken };
}

/** Chamar só depois que `signIn()` E `createAccount()` (o escolhedor com TODAS as contas do aparelho) devolverem
 * "sem credencial salva" — aí sim não há conta Google nenhuma no aparelho (seção 1 do plano). */
export function outcomeForNoAccount(): GoogleSignInOutcome {
  return { status: 'no_account' };
}

export function outcomeForUserCancelled(): GoogleSignInOutcome {
  return { status: 'cancelled', reason: 'user' };
}

/**
 * Qualquer exceção do `checkPlayServices()`/`signIn()`/`createAccount()` que NÃO seja o cancelamento normal (esse
 * vem como resposta, não como erro — ver `outcomeForUserCancelled`) cai aqui. As 3 causas saem como `cancelled`
 * com `reason` próprio, e `messageForCancelled` dá o aviso de cada uma.
 *
 * `code` vem de `GoogleSignInError.code` (`statusCodes.*` do pacote) — string estável mesmo que o TEXTO da
 * mensagem mude (o próprio pacote avisa: o código atravessa a ponte do Nitro dentro de um prefixo `[CODE] ` no
 * texto do erro; se isso mudar, o código some, nunca quebra). `message` só é olhado quando NÃO há `code` — pista
 * FRACA, best-effort, para "interrompido no meio" (`GetCredentialInterruptedException`, doc do Android:
 * "typically indicates a transient error such as a network error"). Não é regra de negócio: se não bater, cai no
 * genérico `unknown`, nunca inventa uma causa.
 */
export function outcomeForNativeError(code?: string, message?: string): GoogleSignInOutcome {
  if (code === 'PLAY_SERVICES_NOT_AVAILABLE') return { status: 'cancelled', reason: 'no_play_services' };
  if (code === undefined && typeof message === 'string' && /interrupt/i.test(message)) {
    return { status: 'cancelled', reason: 'network' };
  }
  return { status: 'cancelled', reason: 'unknown' };
}

/** Aviso para a tela quando o seletor não devolveu conta. `null` = a pessoa fechou por vontade própria: silêncio. */
export function messageForCancelled(
  reason: Extract<GoogleSignInOutcome, { status: 'cancelled' }>['reason'],
): string | null {
  switch (reason) {
    case 'no_play_services':
      return 'Este aparelho está sem o Google Play Services ou com uma versão antiga. Atualize e tente de novo, ou entre com e-mail e senha.';
    case 'network':
      return 'A conexão caiu no meio do caminho. Confira a internet e tente de novo.';
    case 'unknown':
      return 'Não foi possível entrar com o Google agora. Tente de novo ou entre com e-mail e senha.';
    default:
      return null;
  }
}
