import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import { CATEGORY_READ_ROLES, type AdminRideCategory, type CategoryPatchInput } from './categoryTypes';
import { parseCategoryListResponse, parseCategoryResponse, type Parsed } from './categoryResponses';

/**
 * Categorias de corrida (G6) — `GET /v1/admin/settings/categories` e
 * `POST /v1/admin/settings/categories/:slug` (`apps/api/src/routes/admin-operations-settings-route.ts`).
 * Leitura `dono`/`operacao`; escrita condicional ao corpo — ver `categoryTypes.ts`.
 */
export interface CategoryPort {
  list(): Promise<Result<readonly AdminRideCategory[]>>;
  /**
   * `403` (sem código específico) quando o papel não pode escrever o que foi pedido (texto por
   * `operacao` sempre vale; `isEnabled`/`grantLegalClearance` só `dono`). `409 config_conflict`: outra
   * sessão salvou antes. `409` com outro código (`legal_clearance_pending`/`fare_missing`/
   * `legal_clearance_immutable`/`other`): regra de negócio do gatilho — nunca sobrescrita por retry.
   */
  save(slug: string, patch: CategoryPatchInput): Promise<Result<AdminRideCategory>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta de categorias incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpCategoryAdapter(baseUrl: string): CategoryPort {
  const request = createHttpRequester(baseUrl);
  return {
    async list() {
      const result = await request<unknown>({ path: '/v1/admin/settings/categories' });
      return finish(result, parseCategoryListResponse);
    },
    async save(slug, patch) {
      const result = await request<unknown>({ path: `/v1/admin/settings/categories/${encodeURIComponent(slug)}`, method: 'POST', body: patch });
      return finish(result, parseCategoryResponse);
    },
  };
}

export interface MockCategoryOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const NOT_FOUND: ApiError = { kind: 'not_found' };

/** Mesmas cinco categorias seedadas em `apps/api/migrations/0026_create_geography_and_fares.sql`. */
function seedCategories(nowIso: string): AdminRideCategory[] {
  const base = (overrides: Partial<AdminRideCategory> & Pick<AdminRideCategory, 'slug' | 'name' | 'description' | 'seats' | 'kind' | 'carriesPassenger' | 'isEnabled' | 'sortOrder'>): AdminRideCategory => ({
    legalClearanceRequired: false,
    legalClearedAt: null,
    legalClearedBy: null,
    updatedAt: nowIso,
    configVersion: '1',
    ...overrides,
  });
  return [
    base({ slug: 'vuumbora', name: 'VuumBora', description: 'Carro para o dia a dia.', seats: 4, kind: 'base_tier', carriesPassenger: true, isEnabled: true, sortOrder: 10 }),
    base({ slug: 'conforto', name: 'Conforto', description: 'Carro mais espaçoso.', seats: 4, kind: 'base_tier', carriesPassenger: true, isEnabled: true, sortOrder: 20 }),
    base({ slug: 'motorista_mulher', name: 'Motorista mulher', description: 'Corrida com motorista mulher.', seats: 4, kind: 'modifier', carriesPassenger: true, isEnabled: false, sortOrder: 30, legalClearanceRequired: true }),
    base({ slug: 'pet', name: 'Pet', description: 'Corrida com seu animal.', seats: 4, kind: 'modifier', carriesPassenger: true, isEnabled: false, sortOrder: 40, legalClearanceRequired: true }),
    base({ slug: 'entrega', name: 'Entrega', description: 'Envio de objetos.', seats: 0, kind: 'modifier', carriesPassenger: false, isEnabled: false, sortOrder: 50, legalClearanceRequired: true }),
  ];
}

/**
 * Mock explícito. Reproduz as regras do gatilho `ride_categories_guard` (0040) que importam para a
 * TELA: liga sem liberação jurídica pendente recusa (`legal_clearance_pending`); liberação concedida é
 * definitiva (`legal_clearance_immutable`). Não reproduz a checagem de tarifa publicada (`fare_missing`)
 * — este mock não conhece `fare_rule_versions`; a API real é quem recusa isso.
 */
export function createMockCategoryAdapter(options: MockCategoryOptions): CategoryPort {
  const now = options.now ?? (() => Date.now());
  const categories = new Map(seedCategories(new Date(now()).toISOString()).map((item) => [item.slug, item]));

  function role(): AdminRole {
    return (options.role() ?? 'suporte') as AdminRole;
  }
  function deniedToRead(): boolean {
    return !CATEGORY_READ_ROLES.includes(role());
  }

  return {
    async list() {
      if (deniedToRead()) return { ok: false, error: FORBIDDEN };
      return { ok: true, data: [...categories.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug)), origin: 'mock' };
    },
    async save(slug, patch) {
      const current = categories.get(slug);
      if (!current) return { ok: false, error: NOT_FOUND };

      const sensitive = patch.isEnabled !== undefined || patch.grantLegalClearance === true;
      if (sensitive && role() !== 'dono') return { ok: false, error: FORBIDDEN };
      if (!sensitive && deniedToRead()) return { ok: false, error: FORBIDDEN };

      if (patch.expectedConfigVersion !== undefined && patch.expectedConfigVersion !== current.configVersion) {
        return { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } };
      }

      // Mesma convenção de `adminUsers.ts`: o mock nunca checa senha/código (isso é prova contra a API
      // real, não contra este mock) — só a FORMA (presença de `stepUp` quando o campo exige).
      if (patch.isEnabled === true) {
        if (current.legalClearanceRequired && current.legalClearedAt === null) {
          return { ok: false, error: { kind: 'conflict', reason: 'legal_clearance_pending' } };
        }
      }
      if (patch.grantLegalClearance === true && current.legalClearedAt !== null) {
        return { ok: false, error: { kind: 'conflict', reason: 'legal_clearance_immutable' } };
      }

      const next: AdminRideCategory = {
        ...current,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
        ...(patch.isEnabled !== undefined ? { isEnabled: patch.isEnabled } : {}),
        ...(patch.grantLegalClearance ? { legalClearedAt: new Date(now()).toISOString(), legalClearedBy: 'mock-dono' } : {}),
        updatedAt: new Date(now()).toISOString(),
        configVersion: String(Number(current.configVersion) + 1),
      };
      categories.set(slug, next);
      return { ok: true, data: next, origin: 'mock' };
    },
  };
}
