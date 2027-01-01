export type ColorScheme = 'dark' | 'light';
export type ThemePreference = 'auto' | ColorScheme;

/** Valor guardado no aparelho → escolha. Nada guardado, ou valor desconhecido, é o escuro. */
export function toPreference(stored: string | null): ThemePreference {
  return stored === 'auto' || stored === 'light' ? stored : 'dark';
}

export function resolveScheme(preference: ThemePreference, system: ColorScheme): ColorScheme {
  return preference === 'auto' ? system : preference;
}

interface TokenTree {
  readonly [key: string]: unknown;
}

const isToken = (value: unknown): value is { readonly $value: unknown } => typeof value === 'object' && value !== null && '$value' in value;

/** Os tokens do escuro com os valores do claro por cima. Chave que não existe no escuro é erro de digitação: falha alto. */
export function withOverrides<T extends object>(base: T, overrides: TokenTree, path = ''): T {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(overrides)) {
    if (key.startsWith('$')) continue;
    const current = out[key];
    if (current === undefined) throw new Error(`[tokens] modo claro: "${path}${key}" não existe nos tokens`);
    out[key] = isToken(current) ? { ...current, $value: value } : withOverrides(current as object, value as TokenTree, `${path}${key}.`);
  }
  return out as T;
}
