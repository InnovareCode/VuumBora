/**
 * Troca/renovação/revogação do token OAuth do Google ("Conectar com Google"), portado de
 * `InnoChat-nucleo/src/modules/backup/drive-oauth.ts`. `endpoints` injetável para os testes
 * apontarem a um servidor HTTP local.
 */
import { DriveFailure, classifyDriveFailure, type TokenGetter } from './drive.js';

export type OAuthEndpoints = { token: string; revoke: string; about: string };
export const GOOGLE_OAUTH_ENDPOINTS: OAuthEndpoints = {
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  about: 'https://www.googleapis.com/drive/v3/about',
};

export const OAUTH_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
/** Nome fixo da pasta que o app cria no Drive do dono na primeira conexão (docs/contrato-admin-backup.md). */
export const OAUTH_FOLDER_NAME = 'VuumBora - Copias de seguranca';
const TIMEOUT_MS = 30_000;

export function buildAuthorizationUrl(opts: { clientId: string; redirectUri: string; state: string }): string {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: OAUTH_DRIVE_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state: opts.state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

function rawTokenError(body: string): { error: string; description: string } {
  try {
    const obj = JSON.parse(body) as { error?: string; error_description?: string };
    return { error: obj.error ?? '', description: obj.error_description ?? '' };
  } catch {
    return { error: '', description: body.slice(0, 300) };
  }
}

async function postForm(url: string, form: Record<string, string>, doing: string): Promise<{ ok: boolean; status: number; text: string }> {
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { ok: resp.ok, status: resp.status, text: await resp.text().catch(() => '') };
  } catch (err) {
    throw new DriveFailure(`Não foi possível falar com o Google para ${doing}: ${err instanceof Error ? err.message : String(err)}.`, 'network');
  }
}

export type GoogleTokens = { accessToken: string; refreshToken: string | null; expiresIn: number };

export async function exchangeCodeForTokens(opts: { clientId: string; clientSecret: string; code: string; redirectUri: string; endpoints?: OAuthEndpoints }): Promise<GoogleTokens> {
  const endpoints = opts.endpoints ?? GOOGLE_OAUTH_ENDPOINTS;
  const res = await postForm(endpoints.token, { grant_type: 'authorization_code', code: opts.code, client_id: opts.clientId, client_secret: opts.clientSecret, redirect_uri: opts.redirectUri }, 'conectar a conta');
  if (!res.ok) {
    const { error, description } = rawTokenError(res.text);
    const raw = [error, description].filter(Boolean).join(': ').slice(0, 400) || `HTTP ${res.status}`;
    if (error === 'invalid_client') throw new DriveFailure(`O Google recusou a conexão: ${raw}.`, 'oauth_client_invalid', res.status);
    throw new DriveFailure(`O Google recusou a conexão: ${raw}.`, classifyDriveFailure(res.status, res.text), res.status);
  }
  let data: { access_token?: string; refresh_token?: string; expires_in?: number };
  try {
    data = JSON.parse(res.text);
  } catch {
    throw new DriveFailure('O Google aceitou a conexão mas devolveu uma resposta ilegível.', 'unknown');
  }
  if (!data.access_token) throw new DriveFailure('O Google não devolveu o acesso.', 'unknown');
  return { accessToken: data.access_token, refreshToken: data.refresh_token ?? null, expiresIn: data.expires_in ?? 3600 };
}

/** `invalid_grant` é um caso à parte: não é "chave errada", é "a permissão foi retirada" — a única ação é reconectar. */
export async function refreshAccessToken(opts: { clientId: string; clientSecret: string; refreshToken: string; endpoints?: OAuthEndpoints }): Promise<{ accessToken: string; expiresIn: number }> {
  const endpoints = opts.endpoints ?? GOOGLE_OAUTH_ENDPOINTS;
  const res = await postForm(endpoints.token, { grant_type: 'refresh_token', refresh_token: opts.refreshToken, client_id: opts.clientId, client_secret: opts.clientSecret }, 'renovar o acesso');
  if (!res.ok) {
    const { error, description } = rawTokenError(res.text);
    if (error === 'invalid_grant') {
      throw new DriveFailure('O Google recusou renovar o acesso: a conta foi desconectada (revogada, senha trocada ou app do Google Cloud de volta ao modo de teste).', 'oauth_disconnected', res.status);
    }
    const raw = [error, description].filter(Boolean).join(': ').slice(0, 400) || `HTTP ${res.status}`;
    if (error === 'invalid_client') throw new DriveFailure(`O Google recusou renovar o acesso: ${raw}.`, 'oauth_client_invalid', res.status);
    throw new DriveFailure(`O Google recusou renovar o acesso: ${raw}.`, classifyDriveFailure(res.status, res.text), res.status);
  }
  let data: { access_token?: string; expires_in?: number };
  try {
    data = JSON.parse(res.text);
  } catch {
    throw new DriveFailure('O Google aceitou renovar o acesso mas devolveu uma resposta ilegível.', 'unknown');
  }
  if (!data.access_token) throw new DriveFailure('O Google não devolveu o acesso ao renovar.', 'unknown');
  return { accessToken: data.access_token, expiresIn: data.expires_in ?? 3600 };
}

/** Cache por execução: cada ciclo do serviço chama isto uma vez e reaproveita no upload, na listagem e na poda. */
export function oauthTokenGetter(opts: { clientId: string; clientSecret: string; refreshToken: string; endpoints?: OAuthEndpoints }): TokenGetter {
  let cache: { token: string; expiresAt: number } | null = null;
  return async () => {
    if (cache && cache.expiresAt > Date.now() + 60_000) return cache.token;
    const { accessToken, expiresIn } = await refreshAccessToken(opts);
    cache = { token: accessToken, expiresAt: Date.now() + expiresIn * 1000 };
    return accessToken;
  };
}

/** Melhor esforço: falha aqui (rede, token já revogado) não impede o Desconectar de limpar o que é local. */
export async function revokeGoogleToken(token: string, endpoints: OAuthEndpoints = GOOGLE_OAUTH_ENDPOINTS): Promise<void> {
  try {
    await fetch(`${endpoints.revoke}?${new URLSearchParams({ token }).toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // não acionável: o chamador apaga o token local de qualquer forma.
  }
}

export async function fetchAccountEmail(accessToken: string, endpoints: OAuthEndpoints = GOOGLE_OAUTH_ENDPOINTS): Promise<string> {
  let resp: Response;
  try {
    resp = await fetch(`${endpoints.about}?fields=${encodeURIComponent('user(emailAddress)')}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new DriveFailure(`Não foi possível confirmar a conta conectada: ${err instanceof Error ? err.message : String(err)}.`, 'network');
  }
  const text = await resp.text().catch(() => '');
  if (!resp.ok) throw new DriveFailure(`O Google recusou confirmar a conta conectada (${resp.status}).`, classifyDriveFailure(resp.status, text), resp.status);
  const data = JSON.parse(text) as { user?: { emailAddress?: string } };
  if (!data.user?.emailAddress) throw new DriveFailure('O Google não informou o e-mail da conta conectada.', 'unknown');
  return data.user.emailAddress;
}
