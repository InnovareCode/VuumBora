/**
 * Instância ÚNICA do adaptador de corrida do passageiro (`@vuumbora/api-client/passenger`) — a porta
 * real (`quote`/`request`/`status`/`current`/`cancel`/`subscribe`) e, SÓ em modo `mock`, o `control` que
 * avança o tempo da corrida (README do pacote, "O mock não despacha motorista sozinho").
 *
 * De propósito, este arquivo NÃO importa a store nem o simulador (`src/sim/rideSimulator.ts`) — é só a
 * porta. Nenhuma tela usa `passengerRide` direto — tudo passa pela store (ou, para "Ligar 190", pelo
 * `EmergencyCallRow`, que só usa `safetyPort`).
 *
 * ESTADO ATUAL (M5, fatia C9): o modo (`mock` ou `http`) é decidido por TROCA DE MÓDULO, igual à
 * identidade (`../identity/identityClient.ts`) — ver `./mode.ts` para o contrato e o porquê. Resumo:
 * `development` usa `./mode.mock` (o simulador local progride a corrida); `preview`/`production` usam
 * `./mode.http` (API real, mesma `baseUrl` da identidade). Em desenvolvimento, `VUUMBORA_RIDE=http` no
 * ambiente real força `./mode.http` para testar contra uma API local — ver `metro.config.js`.
 *
 * **`control` só existe em modo `mock`.** Quem precisa dele (`../sim/rideSimulator.ts` no caminho mock,
 * e os atalhos de captura `../dev/useDevResumeSeed.ts`/`../dev/useDevRidePhaseOverride.ts`) estreita o
 * tipo por `passengerRide.mode === 'mock'` antes de tocar nele — em `http` essas chamadas são no-op
 * (dev-only; nunca existem em produção, `__DEV__` já as blinda).
 *
 * **`safetyPort`** (M5 §8) em `http` é `POST /v1/trips/:id/sos`. O discador abre ANTES de qualquer chamada
 * de rede (PP-11); quem chama a porta é `useSafetyAlert`, que insiste enquanto a falha for passageira.
 *
 * **`realtime` só existe em `http`** — a conexão de tempo real (`RealtimeConnection<never>`,
 * `@vuumbora/api-client/trip`) que o adaptador usa por dentro do `subscribe`. O `connect()`/`close()` é
 * disparado pelo `SessionProvider` (entrar/sair da sessão) — nunca aqui, neste módulo, que só monta a
 * conexão. `rate()` fala com o servidor; `share()` responde `503 not_implemented_yet` e nenhuma tela o usa.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import {
  createMockPassengerRidePort,
  createPassengerRideHttpAdapter,
  type MockPassengerRideControl,
  type PassengerRidePort,
} from '@vuumbora/api-client/passenger';
import { createRealtimeConnection, createSafetyHttpAdapter, createTripMessageHttpAdapter, type RealtimeConnection, type SafetyPort, type TripMessagePort } from '@vuumbora/api-client/trip';
import { identity } from '../identity/identityClient';
import { rideModeConfig } from './mode';

export type PassengerRideClient =
  | { readonly mode: 'mock'; readonly port: PassengerRidePort; readonly control: MockPassengerRideControl; readonly safetyPort: SafetyPort; readonly messages: TripMessagePort }
  | { readonly mode: 'http'; readonly port: PassengerRidePort; readonly safetyPort: SafetyPort; readonly messages: TripMessagePort; readonly realtime: RealtimeConnection<never> };

function requiredAppVersion(): string {
  const version = Constants.expoConfig?.version;
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('passengerRideClient (http): expoConfig.version ausente — defina "version" em apps/passenger/app.json.');
  }
  return version;
}

function createPassengerRide(): PassengerRideClient {
  const config = rideModeConfig();
  if (config.mode === 'mock') {
    const mock = createMockPassengerRidePort();
    return { mode: 'mock', port: mock.port, control: mock.control, safetyPort: mock.safetyPort, messages: mock.messages.port };
  }
  const { baseUrl, allowInsecureHttp } = config;
  // `exactOptionalPropertyTypes` (tsconfig.base.json): `allowInsecureHttp?: boolean` nos dois pacotes não aceita
  // `undefined` explícito — só entra no objeto quando de fato definida (mesmo padrão de `toRideDraft`).
  const insecure = allowInsecureHttp !== undefined ? { allowInsecureHttp } : {};
  const connection = createRealtimeConnection({ baseUrl, session: identity.session, ...insecure });
  const port = createPassengerRideHttpAdapter({
    baseUrl,
    appVersion: requiredAppVersion(),
    session: identity.session,
    connection,
    ...insecure,
  });
  const safetyPort = createSafetyHttpAdapter({ baseUrl, appVersion: requiredAppVersion(), session: identity.session, role: 'passenger', ...insecure });
  const messages = createTripMessageHttpAdapter({ baseUrl, appVersion: requiredAppVersion(), session: identity.session, role: 'passenger', connection, ...insecure });
  return { mode: 'http', port, safetyPort, messages, realtime: connection };
}

export const passengerRide: PassengerRideClient = createPassengerRide();

// Gancho de prova, SÓ em desenvolvimento no web (igual a `__vuumboraIdentity`/`__vuumboraGeo`): em modo
// `http`, permite simular a queda do canal de tempo real (`window.__vuumboraRide.realtime.close()`) sem
// depender de desligar a rede de verdade. Nunca existe no app da loja.
if (__DEV__ && Platform.OS === 'web') {
  const hooks = globalThis as { __vuumboraRide?: PassengerRideClient };
  hooks.__vuumboraRide = passengerRide;
}
