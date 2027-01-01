/**
 * Aparência escolhida no aparelho, no navegador e no Node. O app instalado usa `scheme.native.ts`.
 * Sem escolha guardada vale o escuro, que é o padrão da marca (decisão do dono, 31/12/2026).
 */
import { resolveScheme, toPreference, type ColorScheme, type ThemePreference } from './schemeModel';

const KEY = 'vuumbora.aparencia';

/** Só o que é usado do navegador: este pacote não carrega os tipos do DOM (os apps e o Node também o leem). */
interface Browser {
  readonly document?: unknown;
  readonly localStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  readonly matchMedia?: (query: string) => { readonly matches: boolean };
}
const browser = globalThis as unknown as Browser;
const inBrowser = browser.document !== undefined;

export function systemScheme(): ColorScheme {
  return inBrowser && browser.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function read(): string | null {
  try {
    return inBrowser ? browser.localStorage.getItem(KEY) : null;
  } catch {
    return null;
  }
}

export function saveThemePreference(preference: ThemePreference): void {
  browser.localStorage.setItem(KEY, preference);
}

export const themePreference: ThemePreference = toPreference(read());
export const colorScheme: ColorScheme = resolveScheme(themePreference, systemScheme());
