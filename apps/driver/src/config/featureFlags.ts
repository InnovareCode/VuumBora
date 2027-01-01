/** Interruptores de produto: constantes de compilação, não configuração de usuário. */
import { Platform } from 'react-native';

/**
 * Login/cadastro com Google (`docs/plano-login-google.md`; no motorista desde a 0.5.0, pedido do dono). Mesma regra do
 * passageiro: em desenvolvimento aparece sempre (seletor simulado); na build que sai do laptop, só quando
 * `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` existe. Fora do iOS: a Apple exige "Entrar com a Apple" junto (plano §5).
 */
export const GOOGLE_SIGN_IN_ENABLED =
  Platform.OS !== 'ios' && (__DEV__ || Boolean(process.env['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID']));
