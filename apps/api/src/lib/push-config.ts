/**
 * Configuração do push remoto (M5, fatia C13), lida do ambiente À PARTE de `env.ts` — mesmo padrão de
 * `geo-config.ts` (Mapbox): ausente ou inválida, NUNCA derruba o boot. Sem `FCM_SERVICE_ACCOUNT_JSON`, o
 * push desliga em silêncio (um aviso no log, uma vez) e a API sobe normal — a oferta e as mudanças de fase
 * continuam chegando pelo socket (R1); só o alcance "com o app morto" fica sem efeito (decisão M5-3:
 * "o M5 fecha sem push remoto").
 *
 *   FCM_SERVICE_ACCOUNT_JSON  o JSON da conta de serviço do Firebase (Project Settings > Service Accounts >
 *                             Generate new private key), o arquivo INTEIRO como uma única linha/variável.
 *                             NUNCA logado — nem o valor, nem um pedaço dele, nem no erro de parse.
 */
export interface PushConfig {
  readonly projectId: string;
  readonly clientEmail: string;
  /** PEM (`-----BEGIN PRIVATE KEY-----...`), como o Firebase exporta. */
  readonly privateKey: string;
}

type Source = Readonly<Record<string, string | undefined>>;

let cachedConfig: PushConfig | null | undefined;
let warnedOnce = false;

/** Só para teste: força a próxima chamada a reler a fonte em vez de devolver o valor em cache. */
export function resetPushConfigCacheForTest(): void {
  cachedConfig = undefined;
  warnedOnce = false;
}

export interface LoadPushConfigResult {
  readonly config: PushConfig | null;
  readonly problems: readonly string[];
}

/**
 * Lê e valida a conta de serviço. Cacheia o resultado (processo inteiro, como `lib/two-factor-config.ts`):
 * o ambiente não muda em produção sem reiniciar o processo, e reparsear JSON a cada push seria desperdício.
 */
export function loadPushConfig(source: Source = process.env): LoadPushConfigResult {
  if (cachedConfig !== undefined) return { config: cachedConfig, problems: [] };

  const raw = (source['FCM_SERVICE_ACCOUNT_JSON'] ?? '').trim();
  if (raw === '') {
    cachedConfig = null;
    if (!warnedOnce) {
      warnedOnce = true;
      console.warn('[push] FCM_SERVICE_ACCOUNT_JSON ausente — push remoto desligado (M5-3); oferta e fase seguem só pelo socket.');
    }
    return { config: null, problems: ['FCM_SERVICE_ACCOUNT_JSON: ausente (push remoto desligado)'] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    cachedConfig = null;
    console.error('[push] FCM_SERVICE_ACCOUNT_JSON não é um JSON válido — push remoto desligado.');
    return { config: null, problems: ['FCM_SERVICE_ACCOUNT_JSON: JSON inválido'] };
  }

  const obj = (parsed ?? {}) as Record<string, unknown>;
  const projectId = typeof obj['project_id'] === 'string' ? obj['project_id'] : '';
  const clientEmail = typeof obj['client_email'] === 'string' ? obj['client_email'] : '';
  const privateKey = typeof obj['private_key'] === 'string' ? obj['private_key'] : '';
  const problems: string[] = [];
  if (!projectId) problems.push('FCM_SERVICE_ACCOUNT_JSON: falta project_id');
  if (!clientEmail) problems.push('FCM_SERVICE_ACCOUNT_JSON: falta client_email');
  if (!privateKey || !privateKey.includes('PRIVATE KEY')) problems.push('FCM_SERVICE_ACCOUNT_JSON: falta private_key (PEM)');

  if (problems.length > 0) {
    cachedConfig = null;
    console.error(`[push] FCM_SERVICE_ACCOUNT_JSON inválido — ${problems.join('; ')} (push remoto desligado).`);
    return { config: null, problems };
  }

  cachedConfig = { projectId, clientEmail, privateKey };
  return { config: cachedConfig, problems: [] };
}
