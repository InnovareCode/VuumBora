/**
 * Porta `GoogleIdTokenVerifier` (login com Google, `docs/plano-login-google.md` §2.1, fatia V1): confere o ID
 * token (JWT) que o app recebeu do Google. Verificação por `jose` (`jwtVerify` + JWKS), nunca escrita à mão:
 *
 *   - assinatura RS256 contra as chaves públicas do Google;
 *   - `iss` ∈ {`accounts.google.com`, `https://accounts.google.com`};
 *   - `aud` ∈ os client IDs configurados (`GoogleAuthConfig.audiences`);
 *   - `exp` não vencido, com folga de relógio de 60 s (a mesma folga que o plano pede).
 *
 * Qualquer uma destas falhas devolve o MESMO `{ ok: false }` (o plano exige "sempre a mesma resposta" para não
 * dar pista de QUAL conferência falhou). `email_verified` NÃO é conferido aqui: é lido do payload pelo chamador
 * (vira `403 google_email_unverified`, resposta DIFERENTE, de propósito).
 *
 * O claim `nonce` SAI daqui (quando presente), mas a CONFERÊNCIA (bater com o nonce do corpo, e só depois
 * consumir o desafio do banco) é do chamador (`google-auth-service.ts`) — sem isto, um ID token válido roubado
 * de outro contexto entraria casado com um nonce recém-emitido para o atacante (replay).
 *
 * `jwks` é INJETÁVEL: a fábrica padrão (`createGoogleIdTokenVerifier`) busca as chaves reais do Google
 * (`createRemoteJWKSet`, com cache pelo `Cache-Control` da resposta, como o `jose` já faz sozinho); os testes
 * passam `createLocalJWKSet` com um par de chaves gerado NO PRÓPRIO TESTE — nunca a rede.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface VerifiedGoogleToken {
  /** O ÚNICO identificador que vale (§2.1): nunca o e-mail. */
  readonly sub: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly name: string | null;
  /** Epoch segundos (`iat` do token) — usado por `delete-account` (§2.3) para exigir token emitido há < 5 min. */
  readonly issuedAt: number;
  /** Claim `nonce` do token, se houver — o chamador confere contra o nonce do corpo ANTES de consumir o desafio. */
  readonly nonce: string | null;
}

export type GoogleTokenVerification = { readonly ok: true; readonly token: VerifiedGoogleToken } | { readonly ok: false };

export interface GoogleIdTokenVerifier {
  verify(idToken: string): Promise<GoogleTokenVerification>;
}

/** Os dois valores de `iss` que o Google usa (com e sem esquema) — fonte: "Verify the Google ID token". */
const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
const CLOCK_TOLERANCE_SECONDS = 60;
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const SUBJECT_PATTERN = /^.{1,255}$/s;

export function verifyWithJwks(audiences: readonly string[], jwks: JWTVerifyGetKey): GoogleIdTokenVerifier {
  return {
    async verify(idToken) {
      if (typeof idToken !== 'string' || idToken.length === 0 || idToken.length > 4096) return { ok: false };
      try {
        const { payload } = await jwtVerify(idToken, jwks, {
          issuer: GOOGLE_ISSUERS,
          audience: [...audiences],
          algorithms: ['RS256'],
          clockTolerance: CLOCK_TOLERANCE_SECONDS,
          requiredClaims: ['sub', 'iat', 'exp'],
        });
        const sub = payload['sub'];
        const iat = payload['iat'];
        if (typeof sub !== 'string' || !SUBJECT_PATTERN.test(sub) || typeof iat !== 'number') return { ok: false };
        const email = typeof payload['email'] === 'string' ? payload['email'] : null;
        const name = typeof payload['name'] === 'string' ? payload['name'] : null;
        const nonce = typeof payload['nonce'] === 'string' ? payload['nonce'] : null;
        return { ok: true, token: { sub, email, emailVerified: payload['email_verified'] === true, name, issuedAt: iat, nonce } };
      } catch {
        // Assinatura, iss, aud, exp, claim ausente, JWT malformado: tudo cai no mesmo `ok:false` (§2.1/§2.2, 401
        // invalid_google_token, sempre a mesma resposta — não revela qual conferência recusou).
        return { ok: false };
      }
    },
  };
}

/** Chaves REAIS do Google (`jose` cuida do cache pelo `Cache-Control` da resposta; uma instância por processo). */
export function createGoogleIdTokenVerifier(audiences: readonly string[]): GoogleIdTokenVerifier {
  return verifyWithJwks(audiences, createRemoteJWKSet(new URL(GOOGLE_JWKS_URL)));
}
