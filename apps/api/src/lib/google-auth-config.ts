/**
 * Configuração do login com Google (`docs/plano-login-google.md` §2.1/§2.2, fatia V1). Lê `process.env` direto
 * (mesmo padrão de `lib/auth-config.ts`), separado da config da identidade normal: a AUSÊNCIA desta variável não
 * é erro de configuração — é "este recurso não está ligado" (503 `google_unavailable` só nas rotas `/v1/auth/google/*`;
 * o resto do login continua de pé, como o plano exige).
 *
 * Não existe segredo aqui (§2.1): só os client IDs (públicos) que a API aceita como `aud` do ID token.
 */

export interface GoogleAuthConfig {
  /** Um ou mais client IDs "Aplicativo da Web" do Google Cloud, aceitos como `aud`. Nunca vazio quando não-nulo. */
  readonly audiences: readonly string[];
}

const AUDIENCE_PATTERN = /^[\w.-]+\.apps\.googleusercontent\.com$/;

/** `null` = variável ausente, vazia ou só com valores que não parecem client ID do Google: a rota responde 503. */
export function loadGoogleAuthConfig(source: NodeJS.ProcessEnv = process.env): GoogleAuthConfig | null {
  const raw = source['GOOGLE_OAUTH_AUDIENCES'];
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const audiences = [...new Set(raw.split(',').map((value) => value.trim()).filter((value) => value.length > 0))];
  if (audiences.length === 0 || !audiences.every((value) => AUDIENCE_PATTERN.test(value))) return null;
  return { audiences };
}
