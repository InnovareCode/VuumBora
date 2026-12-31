/**
 * Login com Google, fatia V1 — kit de teste do verificador de ID token. NUNCA bate na rede: gera um par de
 * chaves RSA NO PRÓPRIO TESTE e assina tokens com ele (`jose`), exatamente como `createGoogleIdTokenVerifier`
 * confere contra as chaves reais do Google, só que local (`createLocalJWKSet`).
 *
 * `GOOGLE_TEST_AUDIENCE` é o mesmo valor de `GOOGLE_OAUTH_AUDIENCES` fixado em `auth-env.ts` — os testes que não
 * passam `audience` explícita batem com o que o app de teste já está configurado para aceitar.
 */
import { exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import { verifyWithJwks, type GoogleIdTokenVerifier } from '../../src/lib/google-id-token-verifier.js';

export const GOOGLE_TEST_AUDIENCE = 'teste-cliente-123.apps.googleusercontent.com';
const KID = 'teste-kid-1';
const ISSUER = 'https://accounts.google.com';

export interface GoogleTestIdentity {
  readonly verifier: GoogleIdTokenVerifier;
  /** Assina um ID token válido (claims podem ser sobrescritas para fabricar um token inválido de propósito). */
  signIdToken(claims: {
    sub: string;
    email?: string | undefined;
    emailVerified?: boolean | undefined;
    name?: string | undefined;
    audience?: string | undefined;
    issuer?: string | undefined;
    issuedAt?: number | undefined;
    expiresInSeconds?: number | undefined;
    /** Claim `nonce` — a revisão I-1 exige que bata com o nonce do corpo; omitir fabrica um token SEM nonce de propósito. */
    nonce?: string | undefined;
  }): Promise<string>;
}

/** Um par de chaves (e, portanto, um "Google" de teste) por chamada — testes que precisam de chaves DIFERENTES chamam de novo. */
export async function createGoogleTestIdentity(audiences: readonly string[] = [GOOGLE_TEST_AUDIENCE]): Promise<GoogleTestIdentity> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: KID, alg: 'RS256', use: 'sig' };
  const localJwks: JWTVerifyGetKey = async () => {
    const { importJWK } = await import('jose');
    return importJWK(jwk, 'RS256');
  };

  return {
    verifier: verifyWithJwks(audiences, localJwks),
    async signIdToken(claims) {
      const now = Math.floor(Date.now() / 1000);
      const issuedAt = claims.issuedAt ?? now;
      const token = new SignJWT({
        email: claims.email,
        email_verified: claims.emailVerified ?? true,
        name: claims.name,
        nonce: claims.nonce,
      })
        .setProtectedHeader({ alg: 'RS256', kid: KID })
        .setSubject(claims.sub)
        .setIssuer(claims.issuer ?? ISSUER)
        .setAudience(claims.audience ?? audiences[0]!)
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + (claims.expiresInSeconds ?? 3600));
      return token.sign(privateKey);
    },
  };
}
