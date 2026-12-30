/**
 * Adaptador `http` de geografia e cotação do passageiro (G3/G4) com `fetch` FALSO: o que vai no fio (caminho, querystring,
 * token, corpo campo a campo), a conferência da resposta de sucesso e o mapeamento de CADA erro do catálogo — que tem de
 * ser IGUAL ao do mock (`catalogError`). A prova contra a API real fica em `apps/api/test/geo-routes.test.ts` e
 * `quote-routes.test.ts` (rotas) e na conferência de ponta a ponta do relatório da G3/G4.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createPassengerGeoHttpAdapter } from '../src/passenger/geo-http-adapter';
import { GEO_QUOTE_ERRORS, type GeoQuoteErrorCode } from '../src/passenger/geo-types';
import { catalogError } from '../src/server-error';

interface Seen { readonly url: string; readonly method: string; readonly headers: Record<string, string>; readonly body: unknown }

function fakeFetch(respond: (seen: Seen) => { status: number; body?: unknown; headers?: Record<string, string> }) {
  const calls: Seen[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const seen: Seen = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: { ...((init?.headers as Record<string, string>) ?? {}) },
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
    };
    calls.push(seen);
    const { status, body, headers } = respond(seen);
    return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(headers ?? {}) } });
  }) as typeof fetch;
  return { impl, calls };
}

const session = { run: <T>(call: (token: string) => Promise<T>) => call('token-de-teste') } as never;
const options = (impl: typeof fetch) => ({ baseUrl: 'https://api.teste.vuumbora.dev/', appVersion: '1.2.3', session, fetch: impl });
const ok = (data: unknown) => ({ status: 200, body: { ok: true, data } });

const QUOTE = {
  quoteId: '6f1d3c2a-0000-4000-8000-000000000001', categorySlug: 'vuumbora', priceCents: 2250, currency: 'BRL',
  fareVersionId: '6f1d3c2a-0000-4000-8000-0000000000aa', isTestFare: true, expiresAt: '2026-11-27T20:05:00.000Z', signature: 'a'.repeat(43),
  pickupEtaRangeS: { min: 240, max: 420 }, availability: 'high',
};
const MIDWAY = { lat: -5.811, lng: -35.2065, label: 'Midway Mall' };
const PRAIA = { lat: -5.871, lng: -35.1825, label: 'Praia Shopping' };

describe('createPassengerGeoHttpAdapter', () => {
  test('cada erro do catálogo vira EXATAMENTE o erro do mock (mesmo kind e code), nas duas portas', async () => {
    for (const [code, entry] of Object.entries(GEO_QUOTE_ERRORS)) {
      const { impl } = fakeFetch(() => ({ status: entry.status, body: { ok: false, error: { code, message: entry.message } } }));
      const { geoPort, quotePort } = createPassengerGeoHttpAdapter(options(impl));
      const expected = catalogError(GEO_QUOTE_ERRORS, code as GeoQuoteErrorCode);
      const search = await geoPort.search({ q: 'midway', kind: 'any' });
      const created = await quotePort.createQuotes({ origin: MIDWAY, destination: PRAIA });
      assert.deepEqual(!search.ok && search.error, expected, code);
      assert.deepEqual(!created.ok && created.error, expected, code);
    }
  });

  test('fora do catálogo: 503 geo_unavailable (servidor sem token), 403 not_passenger_account e 503 unavailable caem no kind certo', async () => {
    const cases: [number, string, string][] = [[503, 'geo_unavailable', 'unavailable'], [403, 'not_passenger_account', 'forbidden'], [503, 'unavailable', 'unavailable']];
    for (const [status, code, kind] of cases) {
      const { impl } = fakeFetch(() => ({ status, body: { ok: false, error: { code, message: 'x' } } }));
      const result = await createPassengerGeoHttpAdapter(options(impl)).quotePort.createQuotes({ origin: MIDWAY, destination: PRAIA });
      assert.equal(!result.ok && result.error.kind, kind, code);
      assert.equal(!result.ok && result.error.code, code);
    }
  });

  test('429 leva o Retry-After', async () => {
    const { impl } = fakeFetch(() => ({ status: 429, body: { ok: false, error: { code: 'rate_limited', message: 'x' } }, headers: { 'retry-after': '17' } }));
    const result = await createPassengerGeoHttpAdapter(options(impl)).geoPort.search({ q: 'midway' });
    assert.deepEqual(!result.ok && result.error, { kind: 'rate_limited', code: 'rate_limited', retryAfterSeconds: 17 });
  });

  test('nearbyDrivers(): coordenada com 6 casas; carro sem posição válida recusa a resposta', async () => {
    const { impl, calls } = fakeFetch(() => ok({ drivers: [{ lat: -5.802, lng: -35.199, id: 'x' }] }));
    const result = await createPassengerGeoHttpAdapter(options(impl)).geoPort.nearbyDrivers({ lat: -5.812345678, lng: -35.2 });
    assert.deepEqual(result.ok && result.data, { drivers: [{ lat: -5.802, lng: -35.199 }] });
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/geo/nearby-drivers?lat=-5.812346&lng=-35.2');
    const bad = await createPassengerGeoHttpAdapter(options(fakeFetch(() => ok({ drivers: [{ lat: 200, lng: 0 }] })).impl)).geoPort.nearbyDrivers({ lat: 0, lng: 0 });
    assert.equal(bad.ok, false);
  });

  test('fio da busca e do pino: querystring codificada, kind=any numa chamada só, near "lat,lng", Bearer e X-App-Version', async () => {
    const { impl, calls } = fakeFetch((seen) =>
      seen.url.includes('/reverse') ? ok({ label: 'Rua X', lat: -5.8, lng: -35.2, inServiceArea: true }) : ok({ results: [] }),
    );
    const { geoPort } = createPassengerGeoHttpAdapter(options(impl));
    await geoPort.search({ q: 'Av. Sen. Salgado Filho, 2234 & cia', kind: 'any', near: { lat: -5.81, lng: -35.21 } });
    await geoPort.search({ q: 'midway' });
    await geoPort.reverse({ lat: -5.8, lng: -35.2 });
    assert.equal(calls.length, 3);
    const first = new URL(calls[0]!.url);
    assert.equal(first.origin + first.pathname, 'https://api.teste.vuumbora.dev/v1/geo/search');
    assert.equal(first.searchParams.get('q'), 'Av. Sen. Salgado Filho, 2234 & cia');
    assert.equal(first.searchParams.get('kind'), 'any');
    assert.equal(first.searchParams.get('near'), '-5.81,-35.21');
    assert.equal(calls[0]!.method, 'GET');
    assert.equal(calls[0]!.headers['Authorization'], 'Bearer token-de-teste');
    assert.equal(calls[0]!.headers['X-App-Version'], '1.2.3');
    assert.equal(new URL(calls[1]!.url).searchParams.has('kind'), false, 'sem kind, o servidor aplica o padrão do contrato');
    assert.equal(calls[2]!.url, 'https://api.teste.vuumbora.dev/v1/geo/reverse?lat=-5.8&lng=-35.2');
  });

  test('coordenada de GPS (até 15 casas) vai com 6 casas no pino e no near; sem notação exponencial', async () => {
    const { impl, calls } = fakeFetch((seen) =>
      seen.url.includes('/reverse') ? ok({ label: 'Rua X', lat: -5.812346, lng: -35.209877, inServiceArea: true }) : ok({ results: [] }),
    );
    const { geoPort } = createPassengerGeoHttpAdapter(options(impl));
    await geoPort.reverse({ lat: -5.812345678901234, lng: -35.20987654321098 });
    await geoPort.search({ q: 'midway', kind: 'any', near: { lat: -5.812345678901234, lng: 0.0000001 } });
    const reverse = new URL(calls[0]!.url);
    assert.equal(reverse.searchParams.get('lat'), '-5.812346');
    assert.equal(reverse.searchParams.get('lng'), '-35.209877');
    assert.equal(new URL(calls[1]!.url).searchParams.get('near'), '-5.812346,0');
  });

  test('fio da cotação: corpo campo a campo (sobra não vai), categorySlugs só se pedido, id codificado no GET', async () => {
    const { impl, calls } = fakeFetch((seen) => (seen.method === 'POST' ? ok({ route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [QUOTE] }) : ok(QUOTE)));
    const { quotePort } = createPassengerGeoHttpAdapter(options(impl));
    const extra = { apelido: 'casa', confirmado: true } as object;
    await quotePort.createQuotes({ origin: { ...MIDWAY, ...extra }, destination: PRAIA, ...extra });
    await quotePort.createQuotes({ origin: MIDWAY, destination: PRAIA, categorySlugs: ['conforto'] });
    await quotePort.getQuote('id/estranho?x');
    assert.equal(calls[0]!.url, 'https://api.teste.vuumbora.dev/v1/quotes');
    assert.equal(calls[0]!.headers['Content-Type'], 'application/json');
    assert.deepEqual(calls[0]!.body, { origin: MIDWAY, destination: PRAIA });
    assert.deepEqual(calls[1]!.body, { origin: MIDWAY, destination: PRAIA, categorySlugs: ['conforto'] });
    assert.equal(calls[2]!.url, 'https://api.teste.vuumbora.dev/v1/quotes/id%2Festranho%3Fx');
  });

  test('bairro: lido na busca e no pino, enviado na cotação; ausente não vira chave; forma estranha conta como desconhecido', async () => {
    const found = { id: 'gc:1', label: 'Rua X', sublabel: 'Tirol, Natal - RN', lat: -5.8, lng: -35.2, source: 'geocoding' };
    const pin = { label: 'Rua X', lat: -5.8, lng: -35.2, inServiceArea: true };
    for (const [sent, expected] of [['Tirol', 'Tirol'], [undefined, undefined], [7, undefined], ['  ', undefined]] as const) {
      const { impl } = fakeFetch((seen) => (seen.url.includes('/reverse') ? ok({ ...pin, neighborhood: sent }) : ok({ results: [{ ...found, neighborhood: sent }] })));
      const { geoPort } = createPassengerGeoHttpAdapter(options(impl));
      const [search, reverse] = [await geoPort.search({ q: 'rua x' }), await geoPort.reverse({ lat: -5.8, lng: -35.2 })];
      assert.ok(search.ok && reverse.ok);
      assert.deepEqual(search.data.results[0], { ...found, ...(expected ? { neighborhood: expected } : {}) });
      assert.deepEqual(reverse.data, { ...pin, ...(expected ? { neighborhood: expected } : {}) });
    }
    const { impl, calls } = fakeFetch(() => ok({ route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [QUOTE] }));
    await createPassengerGeoHttpAdapter(options(impl)).quotePort.createQuotes({ origin: { ...MIDWAY, neighborhood: 'Tirol' }, destination: PRAIA });
    assert.deepEqual(calls[0]!.body, { origin: { ...MIDWAY, neighborhood: 'Tirol' }, destination: PRAIA });
  });

  test('sucesso conferido: a forma certa vem com origin real; forma errada (portal cativo, proxy) vira unknown', async () => {
    const good = fakeFetch(() => ok({ route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [QUOTE] }));
    const created = await createPassengerGeoHttpAdapter(options(good.impl)).quotePort.createQuotes({ origin: MIDWAY, destination: PRAIA });
    assert.ok(created.ok && created.origin === 'real');
    assert.deepEqual(created.ok && created.data.quotes[0], QUOTE);

    // C5b: `pickupEtaRangeS: null` é FORMA VÁLIDA (sem fonte de dado — falha/timeout/categoria de nicho), não erro.
    const niche = fakeFetch(() => ok({ route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [{ ...QUOTE, pickupEtaRangeS: null, availability: 'unknown' }] }));
    const nicheResult = await createPassengerGeoHttpAdapter(options(niche.impl)).quotePort.createQuotes({ origin: MIDWAY, destination: PRAIA });
    assert.ok(nicheResult.ok);
    assert.deepEqual(nicheResult.ok && nicheResult.data.quotes[0]?.pickupEtaRangeS, null);

    const malformed: unknown[] = [
      { route: { distanceM: 9000.5, durationS: 1200, polyline: 'abc' }, quotes: [] },
      { route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [{ ...QUOTE, currency: 'USD' }] },
      { route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [{ ...QUOTE, priceCents: 22.35 }] },
      { route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [{ ...QUOTE, expiresAt: 'amanhã' }] },
      { route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [{ ...QUOTE, availability: 'medium' }] }, // C5b: fora do catálogo de CategoryAvailability
      { route: { distanceM: 9000, durationS: 1200, polyline: 'abc' }, quotes: [{ ...QUOTE, pickupEtaRangeS: { min: 420, max: 240 } }] }, // C5b: faixa invertida
      '<html>login do wi-fi</html>',
    ];
    for (const data of malformed) {
      const { impl } = fakeFetch(() => ok(data));
      const result = await createPassengerGeoHttpAdapter(options(impl)).quotePort.createQuotes({ origin: MIDWAY, destination: PRAIA });
      assert.equal(!result.ok && result.error.kind, 'unknown', JSON.stringify(data));
    }
    const badSearch = fakeFetch(() => ok({ results: [{ id: 'x', label: 'L', sublabel: '', lat: 91, lng: 0, source: 'curated' }] }));
    const search = await createPassengerGeoHttpAdapter(options(badSearch.impl)).geoPort.search({ q: 'midway' });
    assert.equal(!search.ok && search.error.kind, 'unknown');
    const badArea = fakeFetch(() => ok({ areaId: 'a', name: 'N', polygon: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 0]]] }, bbox: [0, 0, 1, 1], center: { lat: 0.5, lng: 0.5 } }));
    const area = await createPassengerGeoHttpAdapter(options(badArea.impl)).geoPort.serviceArea();
    assert.equal(!area.ok && area.error.kind, 'unknown', 'polígono com anel aberto/curto não entra no app');
    // O centro declarado (0045) é de onde o mapa ABRE sem localização: resposta sem ele, ou com
    // coordenada impossível, não pode entrar meia-boca no app (seria `undefined.lat` no PinPicker).
    const polygonOk = { type: 'Polygon', coordinates: [[[-35.42, -5.7], [-35.12, -6.02], [-35.2, -5.66], [-35.42, -5.7]]] };
    const semCentro = fakeFetch(() => ok({ areaId: 'a', name: 'N', polygon: polygonOk, bbox: [-35.42, -6.02, -35.12, -5.66] }));
    const semCentroResult = await createPassengerGeoHttpAdapter(options(semCentro.impl)).geoPort.serviceArea();
    assert.equal(!semCentroResult.ok && semCentroResult.error.kind, 'unknown', 'área sem centro não entra no app');
    const centroImpossivel = fakeFetch(() => ok({ areaId: 'a', name: 'N', polygon: polygonOk, bbox: [-35.42, -6.02, -35.12, -5.66], center: { lat: 91, lng: -35.2 } }));
    const centroImpossivelResult = await createPassengerGeoHttpAdapter(options(centroImpossivel.impl)).geoPort.serviceArea();
    assert.equal(!centroImpossivelResult.ok && centroImpossivelResult.error.kind, 'unknown', 'centro fora da faixa não entra no app');
  });

  test('área e categorias válidas passam inteiras', async () => {
    const polygon = { type: 'Polygon', coordinates: [[[-35.42, -5.7], [-35.12, -6.02], [-35.2, -5.66], [-35.42, -5.7]]] };
    const center = { lat: -5.7945, lng: -35.211 };
    const { impl } = fakeFetch((seen) => (seen.url.endsWith('/v1/service-area')
      ? ok({ areaId: 'a1', name: 'Grande Natal', polygon, bbox: [-35.42, -6.02, -35.12, -5.66], center })
      : ok([{ slug: 'vuumbora', name: 'VuumBora', description: 'Carro para o dia a dia.', seats: 4 }])));
    const { geoPort } = createPassengerGeoHttpAdapter(options(impl));
    const area = await geoPort.serviceArea();
    assert.deepEqual(area.ok && area.data, { areaId: 'a1', name: 'Grande Natal', polygon, bbox: [-35.42, -6.02, -35.12, -5.66], center });
    const categories = await geoPort.categories();
    assert.deepEqual(categories.ok && categories.data, [{ slug: 'vuumbora', name: 'VuumBora', description: 'Carro para o dia a dia.', seats: 4 }]);
  });

  test('sem conexão: network; baseUrl http sem allowInsecureHttp: recusa na montagem', async () => {
    const failing = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    const result = await createPassengerGeoHttpAdapter(options(failing)).geoPort.categories();
    assert.deepEqual(!result.ok && result.error, { kind: 'network', retryable: true });
    assert.throws(() => createPassengerGeoHttpAdapter({ ...options(failing), baseUrl: 'http://api.teste.vuumbora.dev' }), /https/);
  });
});
