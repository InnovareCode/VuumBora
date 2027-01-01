/**
 * Atualização dos apps (docs/atualizacao-dos-apps.md): o que o servidor diz e o que a tela deve mostrar. Sem sessão — o app
 * pergunta também antes do login. A troca do código em si é do `expo-updates`; aqui fica só a decisão.
 */
export type UpdatableApp = 'passenger' | 'driver';

export interface AppUpdateStatus {
  /** Abaixo dela o app pede para atualizar antes de continuar. */
  readonly minimumVersion: string | null;
  /** O app completo mais novo, para instalar. `runtime` é o número da parte nativa. */
  readonly apk: { readonly version: string; readonly runtime: string; readonly url: string } | null;
}

export type AppUpdateNotice =
  | { readonly kind: 'none' }
  /** Já baixada: entra sozinha na próxima abertura, ou agora se a pessoa quiser. */
  | { readonly kind: 'ready' }
  /** Precisa instalar o app completo. */
  | { readonly kind: 'install'; readonly version: string; readonly url: string }
  /** Versão antiga demais. `url` só quando o caminho é instalar; sem ela e sem nada baixado, resta verificar de novo. */
  | { readonly kind: 'required'; readonly ready: boolean; readonly url: string | null };

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Negativo: `a` é mais antiga. Texto que não é versão empata: na dúvida, nunca bloqueia ninguém. */
export function compareVersions(a: string, b: string): number {
  if (!VERSION.test(a) || !VERSION.test(b)) return 0;
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  return left[0]! - right[0]! || left[1]! - right[1]! || left[2]! - right[2]!;
}

export function decideAppUpdate(input: {
  readonly version: string;
  readonly runtime: string;
  /** Há atualização baixada esperando. */
  readonly ready: boolean;
  /** `null`: ainda não respondeu, ou está sem internet. */
  readonly status: AppUpdateStatus | null;
}): AppUpdateNotice {
  const apk = input.status?.apk ?? null;
  const install = apk && Number(apk.runtime) > Number(input.runtime) ? apk : null;
  if (input.status?.minimumVersion && compareVersions(input.version, input.status.minimumVersion) < 0) {
    return { kind: 'required', ready: input.ready, url: apk && compareVersions(input.version, apk.version) < 0 ? apk.url : null };
  }
  if (input.ready) return { kind: 'ready' };
  return install ? { kind: 'install', version: install.version, url: install.url } : { kind: 'none' };
}

function parseStatus(body: unknown, origin: string): AppUpdateStatus | null {
  const data = (body as { ok?: unknown; data?: { minimumVersion?: unknown; apk?: { version?: unknown; runtime?: unknown; url?: unknown } | null } } | null)?.data;
  if (!data || typeof data !== 'object') return null;
  const minimumVersion = typeof data.minimumVersion === 'string' && VERSION.test(data.minimumVersion) ? data.minimumVersion : null;
  const apk = data.apk;
  const valid =
    apk && typeof apk.version === 'string' && VERSION.test(apk.version) && typeof apk.runtime === 'string' && /^\d{1,6}$/.test(apk.runtime) &&
    // O botão só abre o nosso servidor, venha o que vier na resposta.
    typeof apk.url === 'string' && apk.url.startsWith(`${origin}/`);
  return { minimumVersion, apk: valid ? { version: apk.version as string, runtime: apk.runtime as string, url: apk.url as string } : null };
}

/** `null` em qualquer falha: sem resposta, o app segue como está. */
export async function fetchAppUpdateStatus(baseUrl: string, app: UpdatableApp, fetchImpl: typeof fetch = fetch): Promise<AppUpdateStatus | null> {
  const origin = baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetchImpl(`${origin}/v1/app-updates/${app}/status`, { headers: { Accept: 'application/json' }, signal: controller.signal });
    return response.ok ? parseStatus(await response.json(), origin) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
