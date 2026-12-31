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
 * Login/cadastro com Google, só Android (`docs/plano-login-google.md`). Fatias L0 (biblioteca de verdade,
 * `src/auth/googleSignInPortMode.native.ts`, `react-native-nitro-google-signin`) e L1 (telas/mock) prontas; falta
 * só D0 — o dono configurar `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` no ambiente de cada perfil (EAS: development,
 * preview, production — seção 6 do plano).
 *
 * Em DESENVOLVIMENTO o botão continua aparecendo mesmo sem a variável (`__DEV__` isolado): o `metro.config.js`
 * deste app troca `./googleSignInPortMode` por `.mock` em TODO perfil `development`, então o escolhedor simulado
 * nunca precisa de credencial real — é o que a Íris e a Lyra usam para provar o fluxo sem aparelho (`app.config.ts`:
 * alvo web "habilitado só para preview/screenshot").
 *
 * Em PREVIEW/PRODUÇÃO (onde o metro aponta para `.native`, de verdade) o botão só liga quando a variável existe —
 * sem ela, continua exatamente como hoje (desligado), porque `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` ainda não é
 * configurada em nenhum ambiente do EAS. Esta linha troca sozinha quando o dono configurar a variável lá: não há
 * um 2º lugar para lembrar de ligar.
 *
 * Escondido no iOS: Apple exige "Entrar com a Apple" como alternativa equivalente antes de oferecer Google
 * (plano §5) — Android não tem essa exigência.
 */
export const GOOGLE_SIGN_IN_ENABLED =
  Platform.OS !== 'ios' && (__DEV__ || Boolean(process.env['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID']));
