/**
 * O ÚNICO cliente da SELFIE DE CONFERÊNCIA do app (`docs/contrato-foto-motorista.md`, 01/01/2027): distinta do
 * cadastro (`onboardingClient.ts`) porque o pedido nasce do SERVIDOR (periódico, ou depois de um aviso do
 * passageiro), nunca do motorista. Nenhuma tela monta o próprio cliente.
 *
 * **O modo segue `identity.mode`**, mesma regra de `onboardingClient.ts`: `mock` roda sobre
 * `createMockDriverIdentityCheck` (uma instância por carregamento de página); `http` roda sobre
 * `createDriverIdentityCheckHttpAdapter`, com o MESMO `EXPO_PUBLIC_API_URL`/`allowInsecureHttp` de sempre.
 *
 * `control` (abrir um pedido como o servidor faria, forçar falha) só existe em `mock`. Gancho de prova (só
 * `__DEV__` no web): `window.__vuumboraIdentityCheck`.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import {
  createDriverIdentityCheckHttpAdapter,
  createMockDriverIdentityCheck,
  type DriverIdentityCheckPort,
  type MockDriverIdentityCheckControl,
} from '@vuumbora/api-client/driver';
import { identity } from '../identity/identityClient';

const MOCK_UPLOAD_STEP_DELAY_MS = 250;

export interface DriverIdentityCheckClient {
  readonly port: DriverIdentityCheckPort;
  readonly control?: MockDriverIdentityCheckControl;
}

let current: DriverIdentityCheckClient | null = null;

function requiredApiBaseUrl(): string {
  const url = process.env['EXPO_PUBLIC_API_URL'];
  if (typeof url !== 'string' || url.length === 0) {
    throw new Error('EXPO_PUBLIC_API_URL não está definida. Veja a mesma configuração usada por onboardingClient.ts.');
  }
  return url;
}

function requiredAppVersion(): string {
  const version = Constants.expoConfig?.version;
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('identityCheckClient (http): expoConfig.version ausente — defina "version" em apps/driver/app.json.');
  }
  return version;
}

function createHttpClient(): DriverIdentityCheckClient {
  const baseUrl = requiredApiBaseUrl();
  const appVersion = requiredAppVersion();
  const allowInsecureHttp = __DEV__;
  const port = createDriverIdentityCheckHttpAdapter({ baseUrl, appVersion, session: identity.session, allowInsecureHttp }, { allowInsecureHttp });
  return { port };
}

function createMockClient(): DriverIdentityCheckClient {
  const { port, control } = createMockDriverIdentityCheck({ uploadStepDelayMs: MOCK_UPLOAD_STEP_DELAY_MS });
  return { port, control };
}

export function getIdentityCheckClient(): DriverIdentityCheckClient | null {
  if (!current) current = identity.mode === 'mock' ? createMockClient() : createHttpClient();
  return current;
}

/** Descarta o cliente simulado: chamado ao sair da conta, igual a `resetOnboardingClient`. */
export function resetIdentityCheckClient(): DriverIdentityCheckClient | null {
  current = identity.mode === 'mock' ? createMockClient() : null;
  return current;
}

interface IdentityCheckDevHook {
  readonly client: () => DriverIdentityCheckClient | null;
}

export function registerIdentityCheckDevHook(): void {
  if (!__DEV__ || Platform.OS !== 'web') return;
  const hooks = globalThis as { __vuumboraIdentityCheck?: IdentityCheckDevHook };
  hooks.__vuumboraIdentityCheck = { client: () => getIdentityCheckClient() };
}
