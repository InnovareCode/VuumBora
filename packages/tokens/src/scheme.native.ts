/**
 * Aparência escolhida no aparelho. A leitura é SÍNCRONA porque os estilos (`StyleSheet.create`) nascem com as cores ao
 * carregar cada módulo: trocar de aparência é guardar a escolha e recarregar o app (`useThemePreference` de `@vuumbora/ui`).
 */
import { Appearance } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { resolveScheme, toPreference, type ColorScheme, type ThemePreference } from './schemeModel';

const KEY = 'vuumbora.aparencia';

export function systemScheme(): ColorScheme {
  return Appearance.getColorScheme() === 'light' ? 'light' : 'dark';
}

/** Escolhas do aparelho que valem já na primeira tela. */
export function readDeviceSetting(key: string): string | null {
  try {
    return SecureStore.getItem(key);
  } catch {
    // Cofre ilegível (aparelho restaurado de backup): fica o padrão, o app não pode deixar de abrir por uma cor.
    return null;
  }
}

export function saveDeviceSetting(key: string, value: string): void {
  SecureStore.setItem(key, value);
}

export function saveThemePreference(preference: ThemePreference): void {
  saveDeviceSetting(KEY, preference);
}

export const themePreference: ThemePreference = toPreference(readDeviceSetting(KEY));
export const colorScheme: ColorScheme = resolveScheme(themePreference, systemScheme());
