/**
 * Adaptador `http` de `FareAdminPort` (F4): `GET/POST /v1/admin/fare-tables` e
 * `POST /v1/admin/fare-tables/simulate` (`apps/api/src/routes/admin-fare-route.ts`). Primeiro adaptador
 * `http` deste pacote admin — até aqui só existia o `mock` (ver a "Nota para o painel" em `./types`).
 *
 * `serviceAreas()` do contrato K0: `docs/arquitetura-configuracao-painel.md` §1.3 marca
 * `service_areas`/`curated_places` como "fora do painel nesta onda" — NENHUMA rota admin existe para isto
 * ainda (pendência explícita do F4, não esquecimento). Devolve `unavailable` sem chamar rede: a rota
 * pública `GET /v1/service-area` exige sessão de CONTA (passageiro/motorista), não de admin, então não
 * serve de substituta.
 */
import type { CursorPage, Result } from '../index';
import { fieldsOfCatalog } from '../server-error';
import { failWith } from '../trip/result';
import { createAdminHttpRequester, type AdminHttpOptions } from './admin-http';
import {
  FARE_ADMIN_ERRORS,
  type CategoryFareRates,
  type FareAdminPort,
  type FareSimulationInput,
  type FareSimulationResult,
  type FareSimulationRow,
  type FareTableDraft,
  type FareTableVersion,
  type ServiceArea,
} from './types';

export type FareAdminHttpOptions = AdminHttpOptions;

const FIELDS = fieldsOfCatalog(FARE_ADMIN_ERRORS);
/** Sem rede: nenhuma rota admin de área de serviço existe ainda (§1.3, "fora do painel nesta onda"). */
const SERVICE_AREAS_UNAVAILABLE = failWith({ kind: 'unknown' as const, message: 'Área de serviço ainda não é editável pelo painel.' });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function parseCategoryRates(value: unknown): CategoryFareRates | null {
  if (!isRecord(value)) return null;
  const { categorySlug, baseCents, perKmCents, perMinuteCents, minimumFareCents } = value;
  if (!isText(categorySlug) || !isFiniteNumber(baseCents) || !isFiniteNumber(perKmCents) || !isFiniteNumber(perMinuteCents) || !isFiniteNumber(minimumFareCents)) return null;
  return { categorySlug, baseCents, perKmCents, perMinuteCents, minimumFareCents };
}

function parseVersion(value: unknown): FareTableVersion | null {
  if (!isRecord(value)) return null;
  const { fareVersionId, isTest, validFrom, validTo, note, categories } = value;
  if (!isText(fareVersionId) || typeof isTest !== 'boolean' || !isText(validFrom) || !Array.isArray(categories)) return null;
  const parsedCategories = categories.map(parseCategoryRates);
  if (parsedCategories.some((c) => c === null)) return null;
  return {
    fareVersionId,
    isTest,
    validFrom,
    ...(isText(validTo) ? { validTo } : {}),
    ...(isText(note) ? { note } : {}),
    categories: parsedCategories as CategoryFareRates[],
  };
}

function parseFareTablesPage(value: unknown): CursorPage<FareTableVersion> | null {
  if (!isRecord(value) || !Array.isArray(value['items'])) return null;
  const items = value['items'].map(parseVersion);
  if (items.some((v) => v === null)) return null;
  const nextCursor = value['nextCursor'];
  return { items: items as FareTableVersion[], ...(isText(nextCursor) ? { nextCursor } : {}) };
}

function parseSimulationResult(value: unknown): FareSimulationResult | null {
  if (!isRecord(value) || !Array.isArray(value['rows'])) return null;
  const rows: FareSimulationRow[] = [];
  for (const raw of value['rows']) {
    if (!isRecord(raw)) return null;
    const { routeIndex, categorySlug, passengerPriceCents, driverEarningsCents } = raw;
    if (!isFiniteNumber(routeIndex) || !isText(categorySlug) || !isFiniteNumber(passengerPriceCents) || !isRecord(driverEarningsCents)) return null;
    const { fee20, fee25 } = driverEarningsCents;
    if (!isFiniteNumber(fee20) || !isFiniteNumber(fee25)) return null;
    rows.push({ routeIndex, categorySlug, passengerPriceCents, driverEarningsCents: { fee20, fee25 } });
  }
  return { rows };
}

/** O corpo do rascunho, sem `undefined` sobrando — `stepUp` só vai quando presente (nunca em `simulate`, que o descarta no servidor mesmo se vier). */
function draftBody(draft: FareTableDraft): Record<string, unknown> {
  return {
    isTest: draft.isTest,
    ...(draft.note !== undefined ? { note: draft.note } : {}),
    categories: draft.categories.map((c) => ({ categorySlug: c.categorySlug, baseCents: c.baseCents, perKmCents: c.perKmCents, perMinuteCents: c.perMinuteCents, minimumFareCents: c.minimumFareCents })),
    ...(draft.stepUp !== undefined ? { stepUp: draft.stepUp } : {}),
  };
}

export function createHttpFareAdmin(options: FareAdminHttpOptions): FareAdminPort {
  const request = createAdminHttpRequester(options, 'createHttpFareAdmin');
  return {
    async fareTables(input = {}) {
      const query = new URLSearchParams();
      if (input.cursor !== undefined) query.set('cursor', input.cursor);
      if (input.limit !== undefined) query.set('limit', String(input.limit));
      const qs = query.toString();
      return request({ method: 'GET', path: `/v1/admin/fare-tables${qs ? `?${qs}` : ''}`, fields: FIELDS, parse: parseFareTablesPage });
    },
    async createFareTable(draft, idempotencyKey) {
      return request({
        method: 'POST',
        path: '/v1/admin/fare-tables',
        body: draftBody(draft),
        headers: { 'Idempotency-Key': idempotencyKey },
        fields: FIELDS,
        parse: parseVersion,
      });
    },
    async simulate(input: FareSimulationInput) {
      // `stepUp` do rascunho nunca viaja aqui: simulate não grava nada e não o checa (§3.2) — mandá-lo seria
      // expor senha numa chamada que não precisa dela.
      const { stepUp: _stepUp, ...versionDraftWithoutStepUp } = draftBody(input.versionDraft);
      return request({
        method: 'POST',
        path: '/v1/admin/fare-tables/simulate',
        body: { versionDraft: versionDraftWithoutStepUp, routes: input.routes.map((r) => ({ ...(r.label !== undefined ? { label: r.label } : {}), distanceM: r.distanceM, durationS: r.durationS })) },
        fields: FIELDS,
        parse: parseSimulationResult,
      });
    },
    async serviceAreas(): Promise<Result<readonly ServiceArea[]>> {
      return SERVICE_AREAS_UNAVAILABLE;
    },
  };
}
