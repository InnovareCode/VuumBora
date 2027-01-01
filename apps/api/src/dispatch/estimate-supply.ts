/**
 * C5b (M5): a COTAÇÃO passa a dizer, por categoria, se há motorista por perto (`availability`) e em que
 * FAIXA de tempo ele chegaria (`pickupEtaRangeS`) — decisão N23 da Nova (01/12/2026,
 * `docs/decisoes-do-dono.md` M5-8; ver `.claude/agent-memory/nova/project_oferta_na_cotacao.md`). Chamado
 * por `services/quote-service.ts` EM PARALELO com a Directions: precisa ser rápido e NUNCA lançar.
 *
 * Regras duras (N23):
 *   - Reaproveita o MESMO filtro de elegibilidade de `findCandidates` (`repository.ts`) — nunca duplicado.
 *     Para isto existir sem uma corrida (é cotação, pré-pedido), passa um `tripId` fabricado: a exclusão
 *     por `trip_dispatch_exclusions` do filtro nunca encontra linha pra uma corrida que não existe (`NOT
 *     EXISTS` vacuamente verdadeiro) — não é um bypass, é o comportamento correto da MESMA consulta.
 *   - `haversineEstimate` (linha reta × 1,4 a 25 km/h, `matrix.ts`) é a ÚNICA estimativa de tempo aqui. A
 *     Matrix do Mapbox é PROIBIDA: o teto de chamadas por minuto é o MESMO do despacho (caminho crítico);
 *     uma cotação por segundo esgotaria esse teto e derrubaria a atribuição de motorista por uma
 *     estimativa de PRÉ-pedido.
 *   - Falha, timeout ou qualquer exceção ⇒ `{ availability: 'unknown', pickupEtaRangeS: null }` — a
 *     cotação sempre sai, nunca é derrubada por isto.
 *   - Faixa, nunca minuto exato: o MÍNIMO é o tempo medido até o candidato mais próximo; o MÁXIMO soma
 *     `supplyEtaRangeWidthS` (dado do operador, `dispatch_settings`, 0034) — mesmo espírito de
 *     `CategoryQuote.pickupEtaRangeS` (`packages/api-client/src/passenger/types.ts`): mesmo com um mapa
 *     pago o número exato mentiria (o despacho é sequencial e ignora recusas pelo caminho).
 *   - Raio de busca: `dispatch_settings.supply_radius_km` (0035, pós-auditoria do Órion) — NUNCA
 *     `max_radius_km` (10 km, o raio que o despacho real só alcança no PIOR caso, depois de 180s procurando
 *     sem sucesso). Uma cotação com esse alcance é imediata, gratuita e repetível — um canal de localização
 *     que o despacho de verdade jamais exporia tão rápido. Padrão igual ao raio INICIAL do despacho (3 km);
 *     o CHECK da 0035 impede configurar acima de `max_radius_km`.
 *   - Privacidade: categoria de NICHO (`MODIFIER_CATEGORIES` — `motorista_mulher`, `pet`) tem pouca gente;
 *     uma faixa de tempo deixaria o único motorista "achável" por tentativa e erro. Essas categorias saem
 *     só com `availability`, NUNCA `pickupEtaRangeS` (sempre `null`). Pendência registrada para o Órion
 *     revisar (Nova, 01/12/2026).
 *
 * Cache por célula (~1 km, `roundNear` — mesma função e mesmo raciocínio de `services/geo-service.ts`
 * para a busca por proximidade) + categoria, 30 s (`TtlCache`, dedupe de chamada em voo incluído): cotações
 * repetidas da MESMA região não martelam o banco a cada pedido.
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { roundNear, type LatLng } from '../domain/geo-search.js';
import { TtlCache } from '../lib/ttl-cache.js';
import { haversineEstimate } from './matrix.js';
import { findCandidates, findDispatchSettings, MODIFIER_CATEGORIES } from './repository.js';

export type SupplyAvailability = 'high' | 'low' | 'none' | 'unknown';

export interface SupplyEstimate {
  readonly availability: SupplyAvailability;
  readonly pickupEtaRangeS: { readonly min: number; readonly max: number } | null;
}

export const UNKNOWN_SUPPLY_ESTIMATE: SupplyEstimate = { availability: 'unknown', pickupEtaRangeS: null };
const NO_SUPPLY_ESTIMATE: SupplyEstimate = { availability: 'none', pickupEtaRangeS: null };

/** Só precisamos saber "tem pelo menos 1? tem o bastante pra 'high'?" — folga sobre o limiar do operador, nunca ilimitado. */
const CANDIDATE_SAMPLE_LIMIT = 10;
/**
 * Tempo máximo para TODA a estimativa (consulta + cálculo). Estourou ⇒ `unknown`/`null`, nunca segura a
 * cotação. Limitação conhecida e aceita: esta versão do `pg` (8.23) não tem `query_timeout` por chamada,
 * então o `race` abaixo não CANCELA a consulta em voo — ela só deixa de ser esperada aqui (o próprio
 * `findCandidates` tem bounding box + `LIMIT`, então o pior caso é curto; não é "de graça", mas é barato).
 */
const DEFAULT_TIMEOUT_MS = 400;
const CELL_CACHE_TTL_MS = 30_000;
const CELL_CACHE_MAX_ENTRIES = 2_000;

export interface SupplyEstimatorOptions {
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  /** Só os testes: relógio controlado do `TtlCache` (vencer os 30s sem dormir). */
  readonly now?: () => number;
}

export interface SupplyEstimator {
  estimate(cityCode: string, categorySlug: string, origin: LatLng): Promise<SupplyEstimate>;
  /** Só os testes: isola cenários que, de outro modo, dividiriam a mesma célula/categoria. */
  clearCache(): void;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('estimate_supply_timeout')), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function createSupplyEstimator(pool: Pool, options: SupplyEstimatorOptions = {}): SupplyEstimator {
  const cache = new TtlCache<SupplyEstimate>(options.cacheTtlMs ?? CELL_CACHE_TTL_MS, CELL_CACHE_MAX_ENTRIES, options.now);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function compute(cityCode: string, categorySlug: string, cell: LatLng): Promise<SupplyEstimate> {
    const settings = await findDispatchSettings(pool, cityCode);
    const candidates = await findCandidates(pool, {
      // Nenhuma corrida existe ainda (cotação é pré-pedido): um id fabricado nunca casa com
      // `trip_dispatch_exclusions` de verdade — é a MESMA consulta de `findCandidates`, não uma cópia.
      tripId: randomUUID(),
      categorySlug,
      originLat: cell.lat,
      originLng: cell.lng,
      radiusKm: settings.supplyRadiusKm,
      excludeDriverIds: [],
      limit: CANDIDATE_SAMPLE_LIMIT,
      // Na rodada (0064) vários ficam com oferta na mão por segundos: sumir com eles diria "sem motorista" à toa.
      includeWithPendingOffer: true,
    });
    if (candidates.length === 0) return NO_SUPPLY_ESTIMATE;

    const availability: SupplyAvailability = candidates.length >= settings.supplyHighMinDrivers ? 'high' : 'low';
    // Nicho (§3.4, privacidade N23): nunca a faixa de tempo — só o rótulo de disponibilidade.
    if (MODIFIER_CATEGORIES.has(categorySlug)) return { availability, pickupEtaRangeS: null };

    const nearestEtaS = Math.min(...candidates.map((c) => haversineEstimate(cell, { lat: c.lat, lng: c.lng }).durationS));
    const min = Math.round(nearestEtaS);
    return { availability, pickupEtaRangeS: { min, max: min + settings.supplyEtaRangeWidthS } };
  }

  return {
    async estimate(cityCode, categorySlug, origin) {
      const cell = roundNear(origin);
      const key = `${categorySlug}:${cell.lat},${cell.lng}`;
      try {
        const { value } = await cache.get(key, () => withTimeout(compute(cityCode, categorySlug, cell), timeoutMs));
        return value;
      } catch {
        return UNKNOWN_SUPPLY_ESTIMATE;
      }
    },
    clearCache() {
      cache.clear();
    },
  };
}
