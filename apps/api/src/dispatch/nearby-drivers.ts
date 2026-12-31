/**
 * Carros livres perto do passageiro, para desenhar no mapa (pedido do dono, 30/12/2026). É uma noção de "tem gente por
 * perto", não um rastreador:
 *   - posição na grade de ~330 m (`CELL_DEG`), nunca a real, e um carro por célula (a resposta não conta motoristas);
 *   - nada que identifique ou permita ligar uma resposta à outra: sem id, nome, placa, categoria ou direção; ordem da grade;
 *   - busca só no raio da cotação (`supply_radius_km`), a partir da célula de ~1 km do pedido, com cache de 30 s;
 *   - com menos de `minCells` pontos na região não aparece NENHUM: o carro sozinho seria um motorista acompanhável;
 *   - as categorias de nicho não entram na consulta nem aparecem na resposta.
 * Quem chama limita por conta. Nunca vai para log.
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { roundNear, type LatLng } from '../domain/geo-search.js';
import { TtlCache } from '../lib/ttl-cache.js';
import { findCandidates, findDispatchSettings } from './repository.js';

const CELL_DEG = 0.003;
const MAX_CARS = 8;
/** Mínimo de pontos DIFERENTES (não de motoristas: três na mesma célula continuam sendo uma posição só). */
export const MIN_CELLS_TO_SHOW = 3;
const CACHE_TTL_MS = 30_000;
const CACHE_MAX_ENTRIES = 2_000;
/** Categoria comum: todo motorista aprovado atende, então o filtro é "está livre", sem dizer mais nada sobre ele. */
const ANY_DRIVER_CATEGORY = 'vuumbora';

export interface NearbyDrivers {
  near(cityCode: string, point: LatLng): Promise<readonly LatLng[]>;
}

const snap = (value: number): number => Number((Math.round(value / CELL_DEG) * CELL_DEG).toFixed(3));

export function createNearbyDrivers(pool: Pool, now?: () => number, minCells: number = MIN_CELLS_TO_SHOW): NearbyDrivers {
  const cache = new TtlCache<readonly LatLng[]>(CACHE_TTL_MS, CACHE_MAX_ENTRIES, now);

  async function load(cityCode: string, center: LatLng): Promise<readonly LatLng[]> {
    const settings = await findDispatchSettings(pool, cityCode);
    const drivers = await findCandidates(pool, {
      // Não há corrida ainda: um id fabricado nunca casa com `trip_dispatch_exclusions` (mesma receita de `estimate-supply.ts`).
      tripId: randomUUID(),
      categorySlug: ANY_DRIVER_CATEGORY,
      originLat: center.lat,
      originLng: center.lng,
      radiusKm: settings.supplyRadiusKm,
      excludeDriverIds: [],
      includeWithPendingOffer: true,
      limit: MAX_CARS,
    });
    const cells = new Map(drivers.map((driver) => {
      const cell = { lat: snap(driver.lat), lng: snap(driver.lng) };
      return [`${cell.lat},${cell.lng}`, cell] as const;
    }));
    if (cells.size < minCells) return [];
    return [...cells.values()].sort((a, b) => a.lat - b.lat || a.lng - b.lng);
  }

  return {
    async near(cityCode, point) {
      const center = roundNear(point);
      return (await cache.get(`${cityCode}:${center.lat},${center.lng}`, () => load(cityCode, center))).value;
    },
  };
}
