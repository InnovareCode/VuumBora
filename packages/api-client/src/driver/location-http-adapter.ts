/**
 * Adaptador `http` de `DriverLocationPort` (M5, fatia C7): `POST /v1/driver/locations`
 * (`apps/api/src/dispatch/location-route.ts`). Só o transporte de UM lote — a fila persistente que decide
 * quando/quanto enviar é `./location-sender.ts`; este arquivo nem sabe que ela existe (poderia ser
 * chamado direto, sem fila, em quem só quiser mandar um lote avulso).
 */
import { createAuthedRequester, type AuthedHttpOptions } from '../http/authed-requester';
import type { Result } from '../index';
import { fieldsOfCatalog } from '../server-error';
import { DISPATCH_LOCATION_ERRORS } from '../trip/trip-errors';
import type { DriverLocationPort, LocationFix } from './types';

export type DriverLocationHttpOptions = AuthedHttpOptions;

const FIELDS = fieldsOfCatalog(DISPATCH_LOCATION_ERRORS);

const fixBody = (fix: LocationFix) => ({
  point: { latitude: fix.point.latitude, longitude: fix.point.longitude },
  ...(fix.heading !== undefined ? { heading: fix.heading } : {}),
  ...(fix.speedMps !== undefined ? { speedMps: fix.speedMps } : {}),
  ...(fix.accuracyM !== undefined ? { accuracyM: fix.accuracyM } : {}),
  at: fix.at,
  mocked: fix.mocked,
});

/**
 * `call.parse` nunca vê `undefined` (200 sem corpo relevante vira `data` ausente): devolve um sentinela
 * não-nulo para `once()` (`authed-requester.ts`) aceitar como sucesso — `data === null` é o único caso
 * tratado como resposta inesperada ali.
 */
function parseVoid(): true {
  return true;
}

export function createDriverLocationHttpAdapter(options: DriverLocationHttpOptions): DriverLocationPort {
  const request = createAuthedRequester(options, 'createDriverLocationHttpAdapter');
  return {
    async sendLocations(fixes: readonly LocationFix[]): Promise<Result<void>> {
      const result = await request({ method: 'POST', path: '/v1/driver/locations', body: { fixes: fixes.map(fixBody) }, fields: FIELDS, parse: parseVoid });
      return result.ok ? { ok: true, data: undefined, origin: result.origin } : result;
    },
  };
}
