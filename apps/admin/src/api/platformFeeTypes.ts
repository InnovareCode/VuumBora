import type { AdminRole, StepUp } from './types';

/**
 * Comissão e taxa de cancelamento versionadas (F4, `docs/decisoes-do-dono.md` — decisões 3 e 15 ainda
 * ABERTAS: os cortes da faixa 20-25% e o valor da taxa de cancelamento não foram decididos. Esta tela
 * entra VAZIA — nenhum número de negócio é pré-preenchido ou sugerido.
 *
 * ESPELHO manual de `PlatformFeeAdminPort` (`@vuumbora/api-client/admin`, acréscimo do F4), mesmo motivo
 * de `fareTypes.ts`: o admin não importa o pacote em runtime. Diferente da tarifa, aqui o pacote JÁ TEM
 * `stepUp` no próprio `PlatformFeeDraft` (não é um acréscimo meu) — meu espelho segue a mesma forma, só
 * tornando `stepUp` obrigatório no TIPO (no pacote é opcional só porque o campo serviria a um método sem
 * mutação, que esta porta não tem).
 *
 * Faixas de cada campo = os CHECK do banco (migração 0044), não escolha de UI: `commissionBp` 0 a 5000
 * (2000 = 20%; teto 50% pega erro de digitação) e `cancellationFeeCents` 0 a 10000 (teto R$ 100,00).
 */
export const PLATFORM_FEE_ROLES: readonly AdminRole[] = ['dono'];

export function canManagePlatformFees(role: AdminRole | null | undefined): boolean {
  return role === 'dono';
}

export const COMMISSION_BP_MAX = 5000;
export const CANCELLATION_FEE_CENTS_MAX = 10_000;

/** Comissão (pontos-base) e taxa de cancelamento (centavos) de UMA categoria numa versão. */
export interface PlatformFeeRates {
  readonly categorySlug: string;
  readonly commissionBp: number;
  readonly cancellationFeeCents: number;
}

/** Uma versão (nunca editada; publicar de novo fecha esta). Sem `isTest`: toda versão tem autor. */
export interface PlatformFeeVersion {
  readonly feeVersionId: string;
  /** ISO 8601. */
  readonly validFrom: string;
  /** Ausente = vigente. */
  readonly validTo?: string;
  readonly note?: string;
  readonly rates: readonly PlatformFeeRates[];
}

export interface PlatformFeeListResult {
  readonly items: readonly PlatformFeeVersion[];
  readonly nextCursor: string | null;
}

/** `POST /v1/admin/settings/platform-fees`: cria E publica numa chamada, step-up sempre. */
export interface PlatformFeeDraft {
  readonly note?: string;
  readonly rates: readonly PlatformFeeRates[];
  readonly stepUp: StepUp;
}
