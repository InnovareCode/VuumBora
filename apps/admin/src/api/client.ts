import type { ApiError, Result } from './result';
import { CSRF_HEADER_NAME, clearCsrfToken, readCsrfToken } from './csrf';

/**
 * Envelope fixo da API (docs/plano-sistema.md §5):
 *   sucesso: { ok: true,  data: ... }
 *   erro:    { ok: false, error: { code, message, fields?, reason? } }
 */
interface SuccessEnvelope<T> {
  readonly ok: true;
  readonly data: T;
}
interface ErrorEnvelope {
  readonly ok: false;
  readonly error: {
    readonly code?: string;
    readonly message?: string;
    readonly fields?: Readonly<Record<string, string>>;
    readonly reason?: string;
    readonly retryAfterSeconds?: number;
    readonly missing?: readonly string[];
    /** `400 invalid_code` da fila LGPD (confirmar identidade, §B5): quantas tentativas ainda restam. */
    readonly attemptsLeft?: number;
    readonly details?: {
      readonly kind?: string;
      readonly serverMessage?: string;
      readonly smtpCode?: string;
      readonly responseCode?: number;
      readonly command?: string;
      /** Teste de conexão de Mapa/Armazenamento (`POST .../geo/test`, `.../document-storage/test`): motivo seguro do servidor. */
      readonly reason?: string;
      /** `409 provider_not_ready` (roteamento de pagamento): qual família/provedor e o que falta. */
      readonly family?: string;
      readonly provider?: string;
      readonly missing?: readonly string[];
      /** `422/503` do teste de conexão do gateway de pagamento: motivo seguro (`failure`), nunca o corpo do fornecedor. */
      readonly failure?: string;
    };
  };
}
type Envelope<T> = SuccessEnvelope<T> | ErrorEnvelope;

/**
 * A sessão vem em cookie httpOnly — o SPA nunca guarda token (regra do
 * briefing). Por isso só precisamos avisar quem está escutando quando uma
 * chamada volta 401, para a UI inteira (não só a tela atual) voltar ao login.
 */
type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

function mapStatusToError(status: number, body: Envelope<unknown> | undefined, fieldByCode?: Readonly<Record<string, string>>): ApiError {
  const err = body && body.ok === false ? body.error : undefined;
  // Rotas do M3 (fila de documentos): o servidor manda só `{ code, message }`, sem `fields` — o CAMPO vem do
  // catálogo da área, que a porta passa em `fieldByCode` (ver `DOCUMENT_REVIEW_FIELD_BY_CODE`). Só vale para quem
  // passa o mapa: as rotas antigas continuam exatamente como antes.
  const mappedField = fieldByCode && err?.code && Object.hasOwn(fieldByCode, err.code) ? fieldByCode[err.code] : undefined;
  if ((status === 400 || status === 413 || status === 422) && mappedField) {
    return { kind: 'validation', fields: { [mappedField]: err?.message ?? '' } };
  }
  if (status === 400) {
    // `activation_token_invalid` (`POST /auth/activate`) ANTES do genérico: não é um campo de formulário com
    // mensagem própria (é sempre a mesma resposta para as quatro causas — ver o `kind` em result.ts).
    if (err?.code === 'activation_token_invalid') return { kind: 'activation_token_invalid' };
    // Confirmar identidade da fila LGPD (§B5): código errado (com tentativas restantes) e código vencido
    // ANTES do genérico — nenhum dos dois é "corpo inválido" de formulário.
    if (err?.code === 'invalid_code') return { kind: 'privacy_identity_invalid_code', attemptsLeft: err.attemptsLeft ?? 0 };
    if (err?.code === 'code_expired') return { kind: 'privacy_identity_code_expired' };
    // Retorno do Google para a tela de backup: `state` vencido, já usado ou de outra sessão — ANTES do genérico (não é corpo de formulário inválido).
    if (err?.code === 'google_state_invalid') return { kind: 'google_state_invalid' };
    // A maioria das rotas manda `fields` como mapa campo→mensagem; a de e-mail manda só a LISTA de nomes. Normaliza.
    const fields: Readonly<Record<string, string>> | undefined = Array.isArray(err?.fields)
      ? Object.fromEntries((err.fields as readonly string[]).map((name) => [name, '']))
      : err?.fields;
    if (fields && Object.keys(fields).length > 0) return { kind: 'validation', fields };
    return { kind: 'unknown', message: err?.message ?? 'Corpo da requisição inválido.' };
  }
  // Códigos do segundo fator ANTES do 401 genérico: um código errado é 401
  // `invalid_second_factor`, e tratá-lo como "sessão expirada" derrubaria a
  // sessão inteira (ex.: errar o código ao regenerar códigos de recuperação).
  if (status === 401 && err?.code === 'invalid_second_factor') return { kind: 'invalid_second_factor' };
  if (status === 401 && err?.code === 'challenge_invalid') return { kind: 'challenge_invalid' };
  if (status === 401) return { kind: 'unauthorized' };
  // 403 de reautenticação/ativação: senha ou código errados NÃO são "sem permissão" nem sessão caída.
  if (status === 403 && err?.code === 'password_invalid') return { kind: 'password_invalid' };
  // Step-up de tarifa/comissão (F4): o dono ainda não ativou o 2FA — ANTES do 409 genérico.
  if (status === 409 && err?.code === 'two_factor_not_enrolled') return { kind: 'two_factor_not_enrolled' };
  if (status === 403 && err?.code === 'enrollment_token_invalid') return { kind: 'enrollment_token_invalid' };
  if (status === 403 && err?.code === 'two_factor_required_for_role') return { kind: 'two_factor_required_for_role' };
  // Bloqueio de passageiro (A-BLOQ): o admin é a mesma pessoa do cadastro-alvo — não é "sem permissão de papel".
  if (status === 403 && err?.code === 'own_registration') return { kind: 'own_registration' };
  // Resolver caso do antifraude como `suspended` (§A6): `operacao` tem acesso à rota, mas o gatilho do banco
  // nunca aceita `suspended_by` desse papel — ANTES do 403 genérico, senão a tela mostraria "sem permissão".
  if (status === 403 && err?.code === 'driver_suspend_role_required') return { kind: 'driver_suspend_role_required' };
  if (status === 403) return err?.code === 'csrf_token_invalid' ? { kind: 'csrf_invalid' } : { kind: 'forbidden' };
  // Pagamento (F3): nenhum adaptador registrado no código ANTES do 404 genérico ("provedor ainda não configurado").
  if (status === 404 && err?.code === 'provider_unknown') return { kind: 'payment_provider_unknown' };
  // Vincular sujeito à fila LGPD (§B6): o id apontado não existe mais na lista escolhida — ANTES do 404 genérico
  // ("pedido não encontrado" seria a mensagem errada para "a conta/candidatura/inscrição que você escolheu").
  if (status === 404 && err?.code === 'subject_not_found') return { kind: 'privacy_subject_not_found' };
  // Ligar o pedido ao caso do antifraude (L7): quem não existe é o CASO, não o pedido aberto na tela.
  if (status === 404 && err?.code === 'risk_case_not_found') return { kind: 'privacy_risk_case_not_found' };
  if (status === 404) return { kind: 'not_found' };
  // 423 `account_locked` (gestão de usuários, F07): mesma espera progressiva do par e-mail+IP do LOGIN, só que
  // aqui é a senha de reautenticação de uma mutação (criar/desativar/reativar/trocar papel). Status diferente
  // (423, não 429) do `account_locked` do login/step-up de e-mail — mesmo `kind`, a tela trata igual.
  if (status === 423 && err?.code === 'account_locked') return { kind: 'account_locked', retryAfterSeconds: err.retryAfterSeconds ?? 5 };
  if (status === 409 && err?.code === 'email_not_configured') return { kind: 'email_not_configured', missing: err.missing ?? [] };
  // Backup (docs/contrato-admin-backup.md): ligar/copiar/testar/atualizar faltando algo, execução já em andamento, chave já existente.
  if (status === 409 && err?.code === 'backup_incomplete') return { kind: 'backup_incomplete', missing: err.missing ?? [] };
  if (status === 409 && err?.code === 'backup_busy') return { kind: 'backup_busy' };
  if (status === 409 && err?.code === 'backup_key_exists') return { kind: 'backup_key_exists' };
  // Teste de conexão de Mapa/Armazenamento sem credencial salva ainda — `missing` nomeia o CAMPO, nunca o valor.
  if (status === 409 && err?.code === 'geo_not_configured') return { kind: 'settings_not_configured', scope: 'geo', missing: err.missing ?? [] };
  if (status === 409 && err?.code === 'document_storage_not_configured') return { kind: 'settings_not_configured', scope: 'document_storage', missing: err.missing ?? [] };
  // Pagamento (F3): credencial ausente para testar, e provedor escolhido no roteamento sem condição de cobrar — ANTES do 409 genérico.
  if (status === 409 && err?.code === 'payment_gateway_not_configured') return { kind: 'payment_not_configured', missing: err.missing ?? [] };
  if (status === 409 && err?.code === 'provider_not_ready') {
    return { kind: 'payment_provider_not_ready', family: err.details?.family === 'card' ? 'card' : 'pix', provider: err.details?.provider ?? '', missing: err.details?.missing ?? [] };
  }
  if (status === 409) return { kind: 'conflict', reason: err?.reason ?? err?.code ?? 'unknown' };
  if (status === 429 && err?.code === 'account_locked') {
    // Espera por par (1 s … 15 min), não bloqueio de conta. O corpo sempre traz `retryAfterSeconds`; sem ele, um piso curto
    // (e não os 15 min do bloqueio do código) — se ainda valer, o próximo 429 traz o tempo real.
    return { kind: 'account_locked', retryAfterSeconds: err.retryAfterSeconds ?? 5 };
  }
  // Confirmar identidade da fila LGPD (§B5): tentativas esgotadas — o servidor já marcou `identityStatus:
  // 'failed'`. Mensagem própria ("peça um novo código"), diferente do `rate_limited` genérico.
  if (status === 429 && err?.code === 'code_locked') return { kind: 'privacy_identity_code_locked' };
  if (status === 429 && err?.code === 'two_factor_locked') {
    // Mesma informação no corpo e no header `Retry-After`; o corpo basta (CORS não expõe o header sem Access-Control-Expose-Headers).
    return { kind: 'two_factor_locked', retryAfterSeconds: err.retryAfterSeconds ?? 15 * 60 };
  }
  if (status === 429) return { kind: 'rate_limited', ...(err?.retryAfterSeconds != null ? { retryAfterSeconds: err.retryAfterSeconds } : {}) };
  if (status === 422 && err?.code === 'smtp_host_blocked') return { kind: 'smtp_host_blocked' };
  // Pagamento (F3): instância não-produção pedindo PRODUCTION (FC6), e teste de conexão recusado pela CREDENCIAL.
  if (status === 422 && err?.code === 'production_not_allowed_here') return { kind: 'payment_production_not_allowed' };
  if (status === 422 && err?.code === 'payment_gateway_credential_invalid') return { kind: 'payment_test_failed', credential: true, reason: err.details?.failure ?? 'invalid_credential' };
  // Mapa (Mapbox, G3): cache travado em 0 pela licença — nunca aceito, com ou sem step-up (ver `result.ts`).
  if (status === 422 && err?.code === 'geo_cache_locked') return { kind: 'geo_cache_locked' };
  // Teste de conexão (F3): credencial recusada (422) ou falha de rede/serviço do fornecedor (503) — o `reason`
  // seguro vem em `details.reason` (ver comentário acrescentado ao tipo `details` acima).
  if (status === 422 && err?.code === 'geo_token_invalid') return { kind: 'settings_test_failed', scope: 'geo', credential: true, reason: err.details?.reason ?? 'invalid_token' };
  if (status === 422 && err?.code === 'document_storage_access_denied') {
    return { kind: 'settings_test_failed', scope: 'document_storage', credential: true, reason: err.details?.reason ?? 'access_denied' };
  }
  // 503 hoje; 502 é o código antigo, que o proxy da hospedagem trocava por uma página própria. Vêm ANTES do 503 genérico.
  const upstreamFailure = status === 503 || status === 502;
  if (upstreamFailure && err?.code === 'geo_connection_failed') return { kind: 'settings_test_failed', scope: 'geo', credential: false, reason: err.details?.reason ?? 'connection_failed' };
  if (upstreamFailure && err?.code === 'document_storage_connection_failed') {
    return { kind: 'settings_test_failed', scope: 'document_storage', credential: false, reason: err.details?.reason ?? 'connection_failed' };
  }
  if (upstreamFailure && err?.code === 'payment_gateway_connection_failed') return { kind: 'payment_test_failed', credential: false, reason: err.details?.failure ?? 'unknown' };
  if (upstreamFailure && err?.code === 'smtp_delivery_failed') {
    const d = err.details;
    return {
      kind: 'smtp_delivery_failed',
      details: {
        kind: d?.kind ?? 'smtp',
        serverMessage: d?.serverMessage ?? err.message ?? 'Sem detalhe do servidor.',
        ...(d?.smtpCode !== undefined ? { smtpCode: d.smtpCode } : {}),
        ...(d?.responseCode !== undefined ? { responseCode: d.responseCode } : {}),
        ...(d?.command !== undefined ? { command: d.command } : {}),
      },
    };
  }
  if (status === 503 && err?.code === 'encryption_unavailable') return { kind: 'encryption_unavailable' };
  if (status === 503 && err?.code === 'two_factor_unavailable') return { kind: 'two_factor_unavailable' };
  if (status === 503 && err?.code === 'backup_service_offline') return { kind: 'backup_service_offline' };
  if (status === 503) return { kind: 'unavailable', retryable: true };
  if (status >= 500) return { kind: 'unknown', message: err?.message ?? `status HTTP ${status}` };
  return { kind: 'unknown', message: err?.message ?? `status HTTP ${status}` };
}

export interface RequestInput {
  readonly path: string;
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  /**
   * Ações críticas (aprovar/recusar candidatura) mandam isto — mesma chave +
   * mesmo corpo nunca duplica o efeito num retry de rede (ver
   * docs/plano-sistema.md §Idempotency-Key, `src/lib/idempotency.ts`).
   */
  readonly idempotencyKey?: string;
  /** `code` de validação → campo (ver `mapStatusToError`). Ausente = comportamento de sempre. */
  readonly fieldByCode?: Readonly<Record<string, string>>;
  /**
   * Chamado com a resposta crua (antes de ler o corpo), só quando ela chega. Existe para quem precisa de um
   * cabeçalho — hoje só o `view-url`, que lê o `Date` do servidor para medir a validade do link no relógio dele.
   */
  readonly onResponse?: (response: Response) => void;
}

/** `baseUrl` sem barra final. Sempre com cookie (`credentials: 'include'`). */
export function createHttpRequester(baseUrl: string) {
  return async function request<T>({ path, method = 'GET', body, idempotencyKey, fieldByCode, onResponse }: RequestInput): Promise<Result<T>> {
    try {
      const init: RequestInit = { method, credentials: 'include' };
      const headers: Record<string, string> = {};
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
      // CSRF só importa em mutação — GET nunca muda estado (ver src/api/csrf.ts).
      if (method !== 'GET') {
        const csrfToken = readCsrfToken();
        if (csrfToken) headers[CSRF_HEADER_NAME] = csrfToken;
      }
      if (Object.keys(headers).length > 0) init.headers = headers;
      const response = await fetch(`${baseUrl}${path}`, init);
      onResponse?.(response);
      const json: Envelope<T> | undefined = await response.json().catch(() => undefined);

      if (!response.ok || !json || json.ok === false) {
        const error = mapStatusToError(response.status, json, fieldByCode);
        if (error.kind === 'unauthorized') {
          // Sessão morreu — o token de CSRF dela não serve para a próxima
          // (ver src/api/csrf.ts).
          clearCsrfToken();
          for (const listener of unauthorizedListeners) listener();
        }
        return { ok: false, error };
      }
      return { ok: true, data: json.data, origin: 'real' };
    } catch {
      return { ok: false, error: { kind: 'network', retryable: true } };
    }
  };
}
