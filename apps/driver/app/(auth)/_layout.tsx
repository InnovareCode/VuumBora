import { Stack } from 'expo-router';
import { stackScreenOptions } from '../../src/navigation/stackScreenOptions';

/** Rotas públicas do motorista. `boas-vindas` é a porta de entrada: entrar, criar conta, código e recuperação empilham sobre ela. */
export const unstable_settings = { anchor: 'boas-vindas' };

export default function AuthLayout() {
  return <Stack screenOptions={stackScreenOptions} />;
}
