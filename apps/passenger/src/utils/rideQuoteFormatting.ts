import type { FareQuote, RideCategory } from '@vuumbora/api-client/passenger';
import { formatPriceCents } from '../geo/geoFormat';
import { rideCategoryName } from '../data/rideCategoryDisplay';

/** Preço FECHADO da categoria (D-06), direto da cotação (nunca de um texto local). */
export function formatQuotePrice(quote: FareQuote): string {
  return formatPriceCents(quote.priceCents);
}

/**
 * Nome da categoria: o do servidor (`GET /v1/categories`) quando já chegou; senão o catálogo de exibição local (só
 * nome, sem número nenhum), que cai no próprio `slug` para uma categoria nova.
 */
export function categoryName(slug: string, info: readonly RideCategory[]): string {
  return info.find((category) => category.slug === slug)?.name ?? rideCategoryName(slug);
}

/** Legenda curta da categoria, do servidor. `undefined` se as categorias ainda não chegaram. */
export function categoryDescription(slug: string, info: readonly RideCategory[]): string | undefined {
  return info.find((category) => category.slug === slug)?.description;
}

/**
 * Disponibilidade e tempo até o embarque desta categoria (C5b, decisão M5-8 e N23 da Nova, 02/12/2026). Regras do
 * dono, sem exceção:
 * - `'unknown'` não inventa nada: o servidor não calculou isto para esta cotação — some, sem placeholder.
 * - Faixa, NUNCA minuto exato: mesmo com os dois limites iguais depois de arredondar, o número vem do servidor,
 *   nunca escrito como um valor único por nós.
 * - `'none'` NÃO bloqueia o pedido (o botão continua ativo) e o texto não pode soar como erro ou proibição — por
 *   isso o mesmo tom neutro das outras disponibilidades, nunca a cor de aviso/perigo.
 * - Sem faixa mas com disponibilidade conhecida (`high`/`low`, categoria de nicho por privacidade — ex.: motorista
 *   mulher) é um caso NORMAL, não um bug: não há número honesto para mostrar, então a linha some, do mesmo jeito
 *   que sumiria por `'unknown'` — sem distinguir visualmente os dois motivos.
 */
export function categoryEtaLabel(quote: FareQuote): string | undefined {
  if (quote.availability === 'unknown') return undefined;
  if (quote.availability === 'none') return 'sem motorista estimado agora';
  if (!quote.pickupEtaRangeS) return undefined;
  const minMinutes = Math.max(1, Math.round(quote.pickupEtaRangeS.min / 60));
  const maxMinutes = Math.max(minMinutes, Math.round(quote.pickupEtaRangeS.max / 60));
  return `chega em ${minMinutes} a ${maxMinutes} min`;
}
