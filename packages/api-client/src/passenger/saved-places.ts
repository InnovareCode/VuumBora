/**
 * Lugares salvos do passageiro: casa, trabalho e favoritos (`apps/api/src/routes/saved-place-route.ts`, migração 0068).
 * O `id` nasce no app: repetir o envio depois de uma queda de rede não cria outro lugar. Casa e trabalho são únicos.
 */
import type { Place } from '@vuumbora/domain';
import { catalogError, fieldsOfCatalog, type ErrorCatalog } from '../server-error';
import { createAuthedRequester, type AuthedHttpOptions } from '../http/authed-requester';
import type { Result } from '../index';
import { failWith, succeed } from '../trip/result';

export type SavedPlaceKind = 'home' | 'work' | 'favorite';

export interface SavedPlace {
  readonly id: string;
  readonly kind: SavedPlaceKind;
  /** `label` é o nome que a pessoa deu ("Casa", "Academia"). */
  readonly place: Place;
}

export const SAVED_PLACE_NAME_MAX_LENGTH = 40;
export const SAVED_PLACES_MAX = 20;

export interface SavedPlacesPort {
  /** Casa, trabalho e depois os favoritos. */
  list(): Promise<Result<readonly SavedPlace[]>>;
  /** Cria ou altera. Outra casa (ou outro trabalho) substitui a anterior. `409 limit_reached` acima do teto. */
  save(saved: SavedPlace): Promise<Result<SavedPlace>>;
  /** Idempotente. */
  remove(id: string): Promise<Result<void>>;
}

export const SAVED_PLACE_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  not_found: { status: 404, message: 'Lugar não encontrado.' },
  limit_reached: { status: 409, message: `Você já salvou ${SAVED_PLACES_MAX} lugares. Apague um para salvar outro.` },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;
const FIELDS = fieldsOfCatalog(SAVED_PLACE_ERRORS);

const KINDS: readonly unknown[] = ['home', 'work', 'favorite'] satisfies SavedPlaceKind[];

function parseSavedPlace(value: unknown): SavedPlace | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, kind, name, address, neighborhood, lat, lng } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !KINDS.includes(kind) || typeof name !== 'string' || typeof address !== 'string') return null;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const place: Place = { label: name, address, point: { latitude: lat, longitude: lng }, ...(typeof neighborhood === 'string' ? { neighborhood } : {}) };
  return { id, kind: kind as SavedPlaceKind, place };
}

function parseList(value: unknown): readonly SavedPlace[] | null {
  const places = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)['places'] : undefined;
  if (!Array.isArray(places)) return null;
  const parsed = places.map(parseSavedPlace);
  return parsed.every((saved) => saved !== null) ? parsed : null;
}

export function createSavedPlacesHttpAdapter(options: AuthedHttpOptions): SavedPlacesPort {
  const request = createAuthedRequester(options, 'createSavedPlacesHttpAdapter');
  const pathOf = (id: string) => `/v1/saved-places/${encodeURIComponent(id)}`;
  return {
    list: () => request({ method: 'GET', path: '/v1/saved-places', fields: FIELDS, parse: parseList }),
    save: ({ id, kind, place }) =>
      request({
        method: 'PUT',
        path: pathOf(id),
        body: {
          kind,
          name: place.label,
          address: place.address,
          ...(place.neighborhood ? { neighborhood: place.neighborhood } : {}),
          lat: place.point.latitude,
          lng: place.point.longitude,
        },
        fields: FIELDS,
        parse: parseSavedPlace,
      }),
    remove: async (id) => {
      const result = await request({ method: 'DELETE', path: pathOf(id), fields: FIELDS, parse: () => true });
      return result.ok ? { ok: true, data: undefined, origin: result.origin } : result;
    },
  };
}

/** Em memória, para a demonstração: mesmas regras do servidor (únicos por tipo, teto, ordem). */
export function createMockSavedPlaces(initial: readonly SavedPlace[] = []): SavedPlacesPort {
  let places = [...initial];
  return {
    list: async () => succeed(places),
    save: async (saved) => {
      const others = places.filter((item) => item.id !== saved.id && (saved.kind === 'favorite' || item.kind !== saved.kind));
      if (others.length >= SAVED_PLACES_MAX) return failWith(catalogError(SAVED_PLACE_ERRORS, 'limit_reached'));
      places = [...others, saved].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
      return succeed(saved);
    },
    remove: async (id) => {
      places = places.filter((item) => item.id !== id);
      return succeed(undefined);
    },
  };
}
