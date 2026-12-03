/**
 * Modo `http` da corrida do motorista (M5, fatia C10) — fala com a API de verdade
 * (`apps/api/src/trips/driver-trip-route.ts`, `apps/api/src/dispatch/*`). Espelho de
 * `apps/passenger/src/ride/mode.http.ts`; ver `./mode.ts` para o porquê deste arquivo ser lido por
 * uma decisão em tempo de execução, e não pelo resolver do `metro.config.js` (como no passageiro).
 *
 * Mesma `EXPO_PUBLIC_API_URL` da identidade (`../identity/mode.http.ts`) — é a MESMA API, só uma
 * rota diferente por dentro.
 */
import type { RideModeConfig } from './mode';

function requiredApiBaseUrl(): string {
  const url = process.env['EXPO_PUBLIC_API_URL'];
  if (typeof url !== 'string' || url.length === 0) {
    throw new Error(
      'EXPO_PUBLIC_API_URL não está definida. Em desenvolvimento, copie apps/driver/.env.example para .env e preencha ' +
        '(ex.: http://localhost:3101); em preview/produção, defina-a (https) no ambiente do perfil no EAS.',
    );
  }
  return url;
}

export function rideModeConfig(): RideModeConfig {
  return {
    mode: 'http',
    baseUrl: requiredApiBaseUrl(),
    // SÓ desenvolvimento: `baseUrl` http: é recusado na montagem sem isto (B-8d). Preview/produção ficam com
    // `false` (o padrão do pacote): sem o resolver do metro.config.js para abortar a build antes, `__DEV__`
    // falso já impede este arquivo de ser escolhido fora de desenvolvimento (ver `./mode.ts`).
    allowInsecureHttp: __DEV__,
  };
}
