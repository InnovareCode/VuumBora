/**
 * Transporte comum dos adaptadores `http` do PAINEL (F4: primeira porta admin do K0 a ganhar um adaptador
 * real, além do mock). Sessão por COOKIE + CSRF por cabeçalho — nunca Bearer, que é o transporte dos apps
 * (`http/authed-requester.ts`). "Nenhuma porta expõe o token" (comentário no topo de `./types`): quem
 * injeta `csrfToken()` é quem integra (o painel lê do próprio estado de sessão); este módulo só usa.
 *
 * Mesma forma de `http/authed-requester.ts` (timeout por `AbortController`, resposta de sucesso CONFERIDA,
 * erro pelo catálogo da área) — sem o token de acesso Bearer e sem `X-App-Version` (o painel é web, não
 * tem versão de app). Pensado para ser reaproveitado por QUALQUER porta admin nova (hoje: tarifa e
 * comissão); se crescer, candidato a subir para `../http/`.
 */
import type { Result } from '../index';
import { apiErrorFromServerReply, type FieldByCode } from '../server-error';
import { failWith, succeed } from '../trip/result';

export interface AdminHttpOptions {
  readonly baseUrl: string;
  /** Lê o token sincronizador da sessão ATUAL do painel. `undefined`/`null` = manda a requisição sem o cabeçalho (o servidor recusa com `csrf_token_invalid`). */
  readonly csrfToken?: () => string | null | undefined;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  /** Aceita `http:` (texto claro). SÓ desenvolvimento, como `authed-requester.ts`. */
  readonly allowInsecureHttp?: boolean;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function originOf(baseUrl: string, factory: string, allowInsecureHttp: boolean | undefined): string {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new Error(`${factory}: baseUrl não é uma URL válida.`);
  }
  if ((base.protocol !== 'http:' && base.protocol !== 'https:') || base.search || base.hash) {
    throw new Error(`${factory}: baseUrl deve ser http(s) sem query nem fragmento.`);
  }
  if (base.protocol === 'http:' && allowInsecureHttp !== true) {
    throw new Error(`${factory}: baseUrl deve ser https. http só com allowInsecureHttp (apenas desenvolvimento).`);
  }
  return base.origin + base.pathname.replace(/\/+$/, '');
}

export interface AdminCall<T> {
  readonly method: 'GET' | 'POST';
  /** Caminho com a querystring já montada. */
  readonly path: string;
  readonly body?: Record<string, unknown>;
  /** Cabeçalhos extras (ex.: `Idempotency-Key`). Nunca sobrescreve `Accept`/`Content-Type`/`X-CSRF-Token`, que são sempre os desta camada. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly fields: FieldByCode;
  readonly parse: (data: unknown) => T | null;
}

export function createAdminHttpRequester(options: AdminHttpOptions, factory: string): <T>(call: AdminCall<T>) => Promise<Result<T>> {
  const origin = originOf(options.baseUrl, factory, options.allowInsecureHttp);
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const unexpectedResponse = { kind: 'unknown' as const, message: 'Resposta inesperada do servidor.' };
  const networkFailure = { kind: 'network' as const, retryable: true as const };

  return async function request<T>(call: AdminCall<T>): Promise<Result<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { ...call.headers, Accept: 'application/json' };
      const init: RequestInit = { method: call.method, headers, signal: controller.signal, credentials: 'include' };
      if (call.method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(call.body ?? {});
        const token = options.csrfToken?.();
        if (token) headers['X-CSRF-Token'] = token;
      }
      const response = await fetchImpl(`${origin}${call.path}`, init);
      const text = await response.text();
      let json: unknown;
      try {
        json = text.length > 0 ? (JSON.parse(text) as unknown) : undefined;
      } catch {
        json = undefined;
      }
      if (!response.ok) {
        return failWith(apiErrorFromServerReply({ status: response.status, body: json, retryAfterHeader: response.headers.get('retry-after') }, call.fields));
      }
      if (!isRecord(json) || json['ok'] !== true) return failWith(unexpectedResponse);
      const data = call.parse(json['data']);
      return data === null ? failWith(unexpectedResponse) : succeed(data, 'real');
    } catch {
      return failWith(networkFailure);
    } finally {
      clearTimeout(timer);
    }
  };
}
