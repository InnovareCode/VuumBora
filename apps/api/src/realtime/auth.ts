/**
 * Autenticação do quadro `auth` (§4.2): MESMA verificação de `hooks/require-account.ts::requireAccount`
 * (assinatura + sessão viva no banco) — reusada, não reimplementada, para as duas portas nunca
 * divergirem sobre o que é uma sessão válida. A diferença é que aqui também precisamos do TIPO da
 * conta (`accountType`), que o JWT não carrega (de propósito: trocar de tipo de conta não é possível,
 * e o token não precisa saber disso).
 */
import type { Pool } from 'pg';
import type { AuthConfig } from '../lib/auth-config.js';
import { verifyAccessToken } from '../lib/token-crypto.js';
import { findAccountProfileById, isSessionLive } from '../repositories/identity-repository.js';
import type { AccountType } from './types.js';

export interface AuthenticatedFrame {
  readonly accountId: string;
  readonly familyId: string;
  readonly accountType: AccountType;
  /** epoch ms do `exp` do token — quando reautenticar ou o servidor fecha a conexão (§4.2). */
  readonly tokenExpiresAtMs: number;
}

/** `null` para qualquer defeito (token inválido/vencido, sessão revogada, conta sem perfil) — quem chama fecha com `4401`, sem distinguir o motivo (não é dado para o cliente). */
export async function authenticateRealtimeToken(pool: Pool, config: AuthConfig, token: string): Promise<AuthenticatedFrame | null> {
  const claims = verifyAccessToken(config.jwtSecret, token);
  if (!claims) return null;
  if (!(await isSessionLive(pool, claims.sid, claims.sub))) return null;
  const profile = await findAccountProfileById(pool, claims.sub);
  if (!profile) return null;
  return { accountId: claims.sub, familyId: claims.sid, accountType: profile.accountType, tokenExpiresAtMs: claims.exp * 1000 };
}
