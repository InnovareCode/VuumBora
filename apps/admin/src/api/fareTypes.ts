import type { AdminRole, StepUp } from './types';

/**
 * Tarifa versionada (G5, decisão 7 de `docs/decisoes-do-dono.md` — "totalmente flexível pelo painel").
 * ESPELHO manual do contrato de dados de `FareAdminPort` (`@vuumbora/api-client/admin`, fatia K0),
 * mesmo motivo de `paymentTypes.ts`/`documentReviewTypes.ts`: o admin não importa o pacote em runtime
 * (Docker + `Result` diferente). A ÚNICA diferença de propósito: o K0 nasceu ANTES da decisão 7, que
 * exige step-up para publicar — aqui `stepUp` entra em `PublishFareTableInput`, que o pacote não tem.
 *
 * Ainda SEM rota real em `apps/api` (Vega não chegou nela) — `createHttpFareAdapter` usa os caminhos já
 * documentados em `docs/plano-m3-m4.md` §K0 (`GET/POST /v1/admin/fare-tables`, `.../simulate`), mas
 * nenhum servidor responde por eles hoje; o painel roda em modo mock até a rota existir.
 *
 * Versão é imutável: nunca se edita uma versão publicada — publicar de novo fecha a vigente (N8). Por
 * isso não há "salvar rascunho": o formulário vive só no estado da tela até o clique em publicar.
 */
export const FARE_ADMIN_ROLES: readonly AdminRole[] = ['dono'];

export function canManageFares(role: AdminRole | null | undefined): boolean {
  return role === 'dono';
}

/** As duas categorias com tarifa própria no lançamento (decisão 7: "Há duas categorias ligadas no
 * lançamento"). Categorias-modificador (pet, entrega, motorista mulher) não têm tarifa independente. */
export const LAUNCH_FARE_CATEGORIES: ReadonlyArray<{ readonly slug: string; readonly name: string }> = [
  { slug: 'vuumbora', name: 'VuumBora' },
  { slug: 'conforto', name: 'Conforto' },
];

/** Tarifa de UMA categoria, em centavos inteiros. */
export interface CategoryFareRates {
  readonly categorySlug: string;
  readonly baseCents: number;
  readonly perKmCents: number;
  readonly perMinuteCents: number;
  readonly minimumFareCents: number;
}

/** Uma versão de tarifa (nunca editada; publicar de novo fecha esta). */
export interface FareTableVersion {
  readonly fareVersionId: string;
  readonly isTest: boolean;
  /** ISO 8601. */
  readonly validFrom: string;
  /** Ausente = vigente. */
  readonly validTo?: string;
  readonly note?: string;
  readonly categories: readonly CategoryFareRates[];
}

export interface FareTableListResult {
  readonly items: readonly FareTableVersion[];
  readonly nextCursor: string | null;
}

/** O que o formulário publica. `isTest` nunca é escolha da tela: tarifa real é sempre `false` (a de
 * teste já existe, semeada pela migração 0026, e sai de cena na primeira versão real). */
export interface FareTableDraft {
  readonly isTest: false;
  readonly note?: string;
  readonly categories: readonly CategoryFareRates[];
}

/** `POST /v1/admin/fare-tables`: publicar é sempre com reautenticação (decisão 7 — "publicar preço é o
 * gênero 'passa a cobrar'"). */
export interface PublishFareTableInput {
  readonly draft: FareTableDraft;
  readonly stepUp: StepUp;
}

/** Uma rota do simulador — não grava nada. */
export interface FareSimulationRoute {
  readonly label?: string;
  readonly distanceM: number;
  readonly durationS: number;
}

/** `POST /v1/admin/fare-tables/simulate`: preço ao passageiro e ganho do motorista com taxa de 20% e 25%. */
export interface FareSimulationInput {
  readonly versionDraft: FareTableDraft;
  readonly routes: readonly FareSimulationRoute[];
}

export interface FareSimulationRow {
  readonly routeIndex: number;
  readonly categorySlug: string;
  readonly passengerPriceCents: number;
  readonly driverEarningsCents: { readonly fee20: number; readonly fee25: number };
}

export interface FareSimulationResult {
  readonly rows: readonly FareSimulationRow[];
}
