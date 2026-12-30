import type { DriverTripHistoryEntry } from '@vuumbora/api-client/driver';

/** Regras puras do histórico do motorista (M12): período, agrupamento por dia e textos. */
export interface TripHistoryGroup {
  readonly key: string;
  readonly label: string;
  readonly entries: readonly DriverTripHistoryEntry[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const diffDays = Math.round((startOfDay(new Date()) - startOfDay(d)) / DAY_MS);
  if (diffDays === 0) return 'Hoje';
  if (diffDays === 1) return 'Ontem';
  const label = d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'short' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Mais recente primeiro, agrupado por dia-calendário de `endedAt` — a ordem de entrada já é essa. */
export function groupTripsByDay(entries: readonly DriverTripHistoryEntry[]): readonly TripHistoryGroup[] {
  const order: string[] = [];
  const byKey = new Map<string, DriverTripHistoryEntry[]>();
  for (const entry of entries) {
    const key = dayKey(entry.endedAt);
    const bucket = byKey.get(key);
    if (bucket) {
      bucket.push(entry);
    } else {
      byKey.set(key, [entry]);
      order.push(key);
    }
  }
  return order.map((key) => {
    const bucket = byKey.get(key);
    // `order` só ganha uma chave quando `byKey.set` acontece — a entrada sempre existe.
    const entries2 = bucket ?? [];
    return { key, label: dayLabel(entries2[0]?.endedAt ?? new Date().toISOString()), entries: entries2 };
  });
}

export type TripHistoryPeriod = 'hoje' | 'semana' | 'mes' | 'todos';

/** Início do período, pelo calendário do aparelho: vai ao servidor como `from`, nunca filtra só a página já lida. */
export function tripPeriodRange(period: TripHistoryPeriod, now = new Date()): { readonly from?: string } {
  if (period === 'todos') return {};
  const days = period === 'hoje' ? 1 : period === 'semana' ? 7 : 30;
  return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)).toISOString() };
}

export function formatTripTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function formatTripRoute(entry: DriverTripHistoryEntry): string {
  return `${entry.pickup.neighborhood} → ${entry.destination.neighborhood}`;
}

/**
 * Nome de exibição por categoria — os mesmos `key`/nomes canônicos de `ride_categories`
 * (`docs/plano-sistema-dados.md`; replicados aqui, não importados do passageiro:
 * `check-boundaries.mjs` proíbe import cruzado entre os dois apps). Categoria desconhecida cai no
 * próprio id, nunca quebra a tela.
 */
const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  vuumbora: 'VuumBora',
  conforto: 'Conforto',
  motorista_mulher: 'Motorista mulher',
  entrega: 'Entrega',
  pet: 'Pet',
};

export function tripCategoryLabel(categoryId: string): string {
  return CATEGORY_LABEL[categoryId] ?? categoryId;
}

/** Distância e duração vêm da cotação; sem ela o servidor manda 0, e "0,0 km" não é uma distância. */
export function formatTripDistanceKm(distanceM: number): string {
  return `${(distanceM / 1000).toFixed(1).replace('.', ',')} km`;
}

/** "10:12 → 10:31 · 4,8 km", ou só o horário quando a distância não é conhecida. */
export function formatTripTimeAndDistance(entry: DriverTripHistoryEntry): string {
  const time = formatTripTimeRange(entry);
  return entry.distanceM > 0 ? `${time} · ${formatTripDistanceKm(entry.distanceM)}` : time;
}

/** "10:12 → 10:31" — hora de embarque (`assignedAt`, aproximação razoável de início) e de fim. */
export function formatTripTimeRange(entry: DriverTripHistoryEntry): string {
  return `${formatTripTime(entry.assignedAt)} → ${formatTripTime(entry.endedAt)}`;
}

/** Código público "legível" (nunca o `tripId` cru na tela — ele é um UUID interno). */
export function tripPublicCode(tripId: string): string {
  return `VB-${tripId.slice(-4).toUpperCase()}`;
}

export function formatTripDateLabel(iso: string): string {
  const label = new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
  return label.replace('.', '');
}
