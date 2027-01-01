import {
  TRIP_EVENT_ACTOR_TYPES,
  TRIP_STATUSES,
  type AdminCancelTripResult,
  type AdminTripDetail,
  type AdminTripEvent,
  type AdminTripSummary,
  type TripEventActorType,
  type TripStatus,
} from './adminTripTypes';

/**
 * Validação das respostas da operação ao vivo (C15) — mesmo padrão autocontido (e FALHA FECHADA) de
 * `documentReviewResponses.ts`: formato fora do contrato nunca vira dado na tela.
 */

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

type Obj = Readonly<Record<string, unknown>>;

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });

function isRecord(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function typeOf(value: unknown): string {
  if (value === undefined) return 'ausente';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'lista';
  if (value === '') return 'texto vazio';
  return typeof value === 'string' ? 'texto' : typeof value;
}

function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

function text(source: Obj, name: string): Parsed<string> {
  const value = source[name];
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto, veio ${typeOf(value)}`);
}

function optionalText(source: Obj, name: string): Parsed<string | null> {
  const value = source[name];
  if (value === undefined || value === null) return ok(null);
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto ou nulo, veio ${typeOf(value)}`);
}

function tripStatus(source: Obj, name: string): Parsed<TripStatus> {
  const value = source[name];
  return oneOf(TRIP_STATUSES, value) ? ok(value) : fail(`campo "${name}": status de corrida desconhecido (${typeOf(value)})`);
}

function optionalTripStatus(source: Obj, name: string): Parsed<TripStatus | null> {
  const value = source[name];
  if (value === undefined || value === null) return ok(null);
  return oneOf(TRIP_STATUSES, value) ? ok(value) : fail(`campo "${name}": status de corrida desconhecido (${typeOf(value)})`);
}

function actorType(source: Obj, name: string): Parsed<TripEventActorType> {
  const value = source[name];
  return oneOf(TRIP_EVENT_ACTOR_TYPES, value) ? ok(value) : fail(`campo "${name}": ator desconhecido (${typeOf(value)})`);
}

function parseSummary(raw: unknown, what: string): Parsed<AdminTripSummary> {
  if (!isRecord(raw)) return fail(`${what}: esperado objeto, veio ${typeOf(raw)}`);
  const tripId = text(raw, 'tripId');
  if (!tripId.ok) return fail(`${what}: ${tripId.reason}`);
  const status = tripStatus(raw, 'status');
  if (!status.ok) return fail(`${what}: ${status.reason}`);
  const passengerId = text(raw, 'passengerId');
  if (!passengerId.ok) return fail(`${what}: ${passengerId.reason}`);
  const driverId = optionalText(raw, 'driverId');
  if (!driverId.ok) return fail(`${what}: ${driverId.reason}`);
  const categoryId = text(raw, 'categoryId');
  if (!categoryId.ok) return fail(`${what}: ${categoryId.reason}`);
  const requestedAt = text(raw, 'requestedAt');
  if (!requestedAt.ok) return fail(`${what}: ${requestedAt.reason}`);
  return ok({
    tripId: tripId.value,
    status: status.value,
    passengerId: passengerId.value,
    driverId: driverId.value,
    categoryId: categoryId.value,
    requestedAt: requestedAt.value,
  });
}

/** `GET /trips?status=active`: o `data` do envelope É a lista (sem paginação — lista operacional, teto fixo no servidor). */
export function parseAdminTripListResponse(raw: unknown): Parsed<readonly AdminTripSummary[]> {
  if (!Array.isArray(raw)) return fail(`corridas ativas: esperado lista, veio ${typeOf(raw)}`);
  const items: AdminTripSummary[] = [];
  for (const [index, item] of raw.entries()) {
    const one = parseSummary(item, `corridas ativas, item ${index}`);
    if (!one.ok) return one;
    items.push(one.value);
  }
  return ok(items);
}

function parseEvent(raw: unknown, what: string): Parsed<AdminTripEvent> {
  if (!isRecord(raw)) return fail(`${what}: esperado objeto, veio ${typeOf(raw)}`);
  const fromStatus = optionalTripStatus(raw, 'fromStatus');
  if (!fromStatus.ok) return fail(`${what}: ${fromStatus.reason}`);
  const toStatus = tripStatus(raw, 'toStatus');
  if (!toStatus.ok) return fail(`${what}: ${toStatus.reason}`);
  const actor = actorType(raw, 'actorType');
  if (!actor.ok) return fail(`${what}: ${actor.reason}`);
  const actorId = optionalText(raw, 'actorId');
  if (!actorId.ok) return fail(`${what}: ${actorId.reason}`);
  const reason = optionalText(raw, 'reason');
  if (!reason.ok) return fail(`${what}: ${reason.reason}`);
  const createdAt = text(raw, 'createdAt');
  if (!createdAt.ok) return fail(`${what}: ${createdAt.reason}`);
  return ok({
    fromStatus: fromStatus.value,
    toStatus: toStatus.value,
    actorType: actor.value,
    actorId: actorId.value,
    reason: reason.value,
    createdAt: createdAt.value,
  });
}

/** `GET /trips/:id`: resumo + origem/destino + linha do tempo (mais antiga primeiro — a tela não reordena). */
export function parseAdminTripDetailResponse(raw: unknown): Parsed<AdminTripDetail> {
  if (!isRecord(raw)) return fail(`corrida: esperado objeto, veio ${typeOf(raw)}`);
  const summary = parseSummary(raw, 'corrida');
  if (!summary.ok) return summary;

  const originRaw = raw['origin'];
  if (!isRecord(originRaw)) return fail(`corrida, campo "origin": esperado objeto, veio ${typeOf(originRaw)}`);
  const originLabel = text(originRaw, 'label');
  if (!originLabel.ok) return fail(`corrida, origem: ${originLabel.reason}`);
  const originAddress = text(originRaw, 'address');
  if (!originAddress.ok) return fail(`corrida, origem: ${originAddress.reason}`);

  const destinationRaw = raw['destination'];
  if (!isRecord(destinationRaw)) return fail(`corrida, campo "destination": esperado objeto, veio ${typeOf(destinationRaw)}`);
  const destinationLabel = text(destinationRaw, 'label');
  if (!destinationLabel.ok) return fail(`corrida, destino: ${destinationLabel.reason}`);
  const destinationAddress = text(destinationRaw, 'address');
  if (!destinationAddress.ok) return fail(`corrida, destino: ${destinationAddress.reason}`);

  const eventsRaw = raw['events'];
  if (!Array.isArray(eventsRaw)) return fail(`corrida: campo "events": esperado lista, veio ${typeOf(eventsRaw)}`);
  const events: AdminTripEvent[] = [];
  for (const [index, item] of eventsRaw.entries()) {
    const one = parseEvent(item, `corrida, evento ${index}`);
    if (!one.ok) return one;
    events.push(one.value);
  }

  const ratingRaw = raw['rating'];
  let rating: AdminTripDetail['rating'] = null;
  if (ratingRaw !== undefined && ratingRaw !== null) {
    if (!isRecord(ratingRaw) || typeof ratingRaw['stars'] !== 'number') return fail('corrida: campo "rating" fora do formato');
    rating = { stars: ratingRaw['stars'], comment: typeof ratingRaw['comment'] === 'string' ? ratingRaw['comment'] : null };
  }

  return ok({
    ...summary.value,
    origin: { label: originLabel.value, address: originAddress.value },
    destination: { label: destinationLabel.value, address: destinationAddress.value },
    events,
    rating,
  });
}

/** `POST /trips/:id/cancel`: `{ status }`. */
export function parseAdminCancelTripResponse(raw: unknown): Parsed<AdminCancelTripResult> {
  if (!isRecord(raw)) return fail(`cancelamento: esperado objeto, veio ${typeOf(raw)}`);
  const status = tripStatus(raw, 'status');
  if (!status.ok) return fail(`cancelamento: ${status.reason}`);
  return ok({ status: status.value });
}
