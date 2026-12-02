/**
 * Modo `http` da corrida (M5, fatia C9): `preview` e `production` SEMPRE caem aqui (resolver do
 * `metro.config.js`); `development` cai aqui só com `VUUMBORA_RIDE=http` no ambiente real. Fala com a API
 * de verdade (`apps/api/src/trips/passenger-route.ts`). Ver `./mode.ts` para o porquê da troca ser de
 * módulo, não de `if`.
 *
 * Mesma `EXPO_PUBLIC_API_URL` da identidade (`../identity/mode.http.ts`) — é a MESMA API, só uma rota
 * diferente por dentro.
 */
import type { RideModeConfig } from './mode';

function requiredApiBaseUrl(): string {
  const url = process.env['EXPO_PUBLIC_API_URL'];
  if (typeof url !== 'string' || url.length === 0) {
    throw new Error(
      'EXPO_PUBLIC_API_URL não está definida. Em desenvolvimento, copie apps/passenger/.env.example para .env e preencha ' +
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
    // `false` (o padrão do pacote) e a build já abortou antes se `EXPO_PUBLIC_API_URL` não fosse https
    // (`metro.config.js`, `assertApiUrlIsHttps`).
    allowInsecureHttp: __DEV__,
  };
}
