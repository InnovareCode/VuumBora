/** Importar ANTES de `./setup.js` (que carrega `src/env.ts`): tetos por conta baixos, para o teste os atingir em poucas chamadas. */
process.env['DRIVER_ROUTES_RATE_LIMIT_MAX'] = '3';
process.env['TRIP_ROUTES_RATE_LIMIT_MAX'] = '3';
process.env['APP_POLL_PER_ACCOUNT_PER_MINUTE'] = '3';
