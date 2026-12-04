import type { AdminRole } from './types';

/**
 * Categorias de corrida (G6, `docs/arquitetura-configuracao-painel.md` §3.2) —
 * `GET /v1/admin/settings/categories` e `POST /v1/admin/settings/categories/:slug`
 * (`apps/api/src/routes/admin-operations-settings-route.ts`).
 *
 * ESPELHO manual, mesmo motivo de `dispatchSettingsTypes.ts`. O papel de LEITURA é o mesmo
 * `dono`/`operacao` do despacho (`requireOperationsAccess`, mesmo arquivo); a ESCRITA é CONDICIONAL ao
 * corpo (`requireCategoryWriteAccess`): texto/ordem vale para os dois papéis, mas ligar/desligar
 * (`isEnabled`, qualquer valor) ou conceder liberação jurídica exige `dono` — e, além do papel, exige
 * STEP-UP quando LIGA (`isEnabled: true`) ou concede a liberação (não quando desliga).
 */
export const CATEGORY_READ_ROLES: readonly AdminRole[] = ['dono', 'operacao'];

export type CategoryKind = 'base_tier' | 'modifier';

export interface AdminRideCategory {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly seats: number;
  readonly kind: CategoryKind;
  readonly carriesPassenger: boolean;
  readonly isEnabled: boolean;
  readonly sortOrder: number;
  /** D-08/D-09: categoria que só liga com liberação jurídica concedida. Estrutural — o painel não cria nem apaga isto. */
  readonly legalClearanceRequired: boolean;
  /** `null` = liberação pendente. Preenchida é DEFINITIVA (nunca volta a `null` nem muda). */
  readonly legalClearedAt: string | null;
  readonly legalClearedBy: string | null;
  readonly updatedAt: string;
  /** Inteiro opaco (string) calculado a partir de `updatedAt` em microssegundos — nunca o próprio `updatedAt`. */
  readonly configVersion: string;
}

export interface CategoryPatchInput {
  readonly name?: string;
  readonly description?: string;
  readonly sortOrder?: number;
  readonly isEnabled?: boolean;
  readonly grantLegalClearance?: true;
  readonly expectedConfigVersion?: string;
  readonly stepUp?: { readonly password: string; readonly code: string };
}
