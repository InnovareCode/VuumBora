/**
 * Onde o link de uso único do pacote de dados (fase L2, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B5)
 * aponta. Mesmo molde de `legal-config.ts` (lê `process.env` direto, FALHA FECHADO): sem uma URL base
 * válida, `POST /v1/admin/privacy/requests/:id/fulfil/export` responde 503 `unavailable` — o resto da
 * fila LGPD segue de pé, só a exportação falha.
 *
 * O endereço é o da própria API pública (`GET /v1/privacy/exports/:token` não tem tela própria ainda —
 * "a tela vem depois", escopo desta fatia): em produção é o host público da API; em teste, qualquer
 * origem fixa serve, já que o e-mail nunca é enviado de verdade.
 */
import { z } from 'zod';

const schema = z.object({
  /** Sem valor padrão de propósito: o host público é decisão de deploy, a API não inventa endereço. */
  PRIVACY_EXPORT_BASE_URL: z.string().trim().optional(),
});

export interface PrivacyExportConfig {
  /** Sem barra no fim, sem query nem fragmento. */
  readonly baseUrl: string;
}

/** Mesma validação de `legal-config.ts#normalizeBaseUrl`: https obrigatório em produção; credencial, query e fragmento nunca. */
function normalizeBaseUrl(raw: string | undefined, source: NodeJS.ProcessEnv): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const production = source['NODE_ENV'] === 'production';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !production)) return null;
  if (url.username || url.password || url.search || url.hash || !url.hostname) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** `null` quando a configuração não permite montar o link (a rota responde 503 `unavailable`). */
export function loadPrivacyExportConfig(source: NodeJS.ProcessEnv = process.env): PrivacyExportConfig | null {
  const parsed = schema.safeParse(source);
  if (!parsed.success) return null;
  const baseUrl = normalizeBaseUrl(parsed.data.PRIVACY_EXPORT_BASE_URL, source);
  return baseUrl ? { baseUrl } : null;
}

/** O link que vai no e-mail. `token` já é opaco (base64url, `lib/token-crypto.ts#newOpaqueToken`): nada a escapar. */
export function exportDownloadUrl(config: PrivacyExportConfig, token: string): string {
  return `${config.baseUrl}/v1/privacy/exports/${token}`;
}
