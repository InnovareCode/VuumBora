/**
 * Interruptores de produto que dependem de decisão do dono — constantes de compilação, não
 * configuração de usuário. Ligar um deles é mudar uma linha aqui DEPOIS da decisão, não antes.
 */
import { Platform } from 'react-native';

/**
 * Login social GENÉRICO ("Continuar com Google/Apple" desabilitados, `SocialSignInSection`). Decisão 8 de
 * docs/decisoes-do-dono.md: Apple segue em aberto (exige "Entrar com a Apple" no iOS por causa da regra 4.8 da
 * App Store — `docs/plano-login-google.md` §5). Botão desabilitado numa tela de loja promete o que não existe (e
 * reprova revisão), por isso a seção NEM É RENDERIZADA enquanto isto for `false`. O Google já tem botão PRÓPRIO
 * (`GOOGLE_SIGN_IN_ENABLED`, abaixo) — este interruptor aqui é só o que sobrou: Apple e o placeholder genérico.
 */
export const SOCIAL_SIGN_IN_ENABLED = false;

/**
 * Login/cadastro com Google, só Android (`docs/plano-login-google.md`). Fatia L1: só o MODO MOCK está pronto
 * (`src/auth/googleSignInPort.ts`) — o escolhedor de contas é simulado, sem Credential Manager (isso é a L0,
 * ainda não rodou) e sem as credenciais do dono (D0: client ID Web + as 3 SHA-1, seção 6 do plano). Por isso o
 * botão só aparece em desenvolvimento: `__DEV__` cobre os dois perfis (`preview` e `production` saem com
 * `__DEV__ === false`), então "desligado por padrão em preview/produção" é automático, não um valor a lembrar de
 * trocar por perfil. Quando a L0 e o D0 estiverem prontos, trocar esta linha (não lançar o mock implícito).
 * Escondido no iOS: Apple exige "Entrar com a Apple" como alternativa equivalente antes de oferecer Google
 * (plano §5) — Android não tem essa exigência. O alvo web conta como Android aqui de propósito: ele só existe
 * para screenshot/revisão em desenvolvimento (`app.config.ts`: "habilitado só para preview/screenshot"), nunca
 * vai à loja, e é onde a Íris e a Lyra provam o fluxo sem precisar de um aparelho Android físico.
 */
export const GOOGLE_SIGN_IN_ENABLED = __DEV__ && Platform.OS !== 'ios';
