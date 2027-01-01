/**
 * Aparência do app: automático, claro ou escuro (pedido do dono, 31/12/2026; escuro é o padrão). As cores entram nos
 * estilos quando o app carrega (`@vuumbora/tokens`, `scheme.native.ts`), então trocar é guardar e recarregar.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, DevSettings, Platform, useColorScheme } from 'react-native';
import * as Updates from 'expo-updates';
import { colorScheme, saveThemePreference, systemScheme, themePreference, type ThemePreference } from '@vuumbora/tokens';

export const THEME_LABEL: Readonly<Record<ThemePreference, string>> = { auto: 'Automático', light: 'Claro', dark: 'Escuro' };

async function reloadApp(): Promise<void> {
  if (Platform.OS === 'web') (globalThis as unknown as { location: { reload(): void } }).location.reload();
  else if (__DEV__) DevSettings.reload();
  else await Updates.reloadAsync();
}

export interface ThemeChoice {
  readonly preference: ThemePreference;
  readonly failed: boolean;
  readonly choose: (next: ThemePreference) => void;
}

/** O que está guardado agora: pode mudar sem recarregar, quando a nova escolha dá na mesma cor. */
let saved: ThemePreference = themePreference;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const current = () => saved;

/** Escolher o que já está na tela (ex.: "Automático" com o celular no mesmo modo) só guarda, sem recarregar. */
export function useThemeChoice(): ThemeChoice {
  const preference = useSyncExternalStore(subscribe, current, current);
  const [failed, setFailed] = useState(false);
  const choose = useCallback((next: ThemePreference) => {
    try {
      saveThemePreference(next);
    } catch {
      setFailed(true);
      return;
    }
    saved = next;
    listeners.forEach((listener) => listener());
    setFailed(false);
    if ((next === 'auto' ? systemScheme() : next) !== colorScheme) void reloadApp().catch(() => setFailed(true));
  }, []);
  return { preference, failed, choose };
}

/**
 * No automático, acompanha o celular quando ele muda de claro para escuro com o app aberto. Recarrega SÓ com `canReload`
 * (telas de descanso: início, histórico, perfil), nunca no meio de uma corrida nem de um formulário.
 */
export function useFollowSystemTheme(canReload: boolean): void {
  const system = useColorScheme();
  useEffect(() => {
    const follow = () => {
      if (canReload && saved === 'auto' && AppState.currentState === 'active' && systemScheme() !== colorScheme) void reloadApp().catch(() => undefined);
    };
    follow();
    const subscription = AppState.addEventListener('change', follow);
    return () => subscription.remove();
  }, [canReload, system]);
}
