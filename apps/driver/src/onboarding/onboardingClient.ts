/**
 * O ÚNICO cliente do CADASTRO DE MOTORISTA do app (M3, fatia D6 do `docs/plano-m3-m4.md`; adaptador `http` ligado na
 * rodada 2 do F06): vínculo com a candidatura, etapa 2 (dados, CNH, endereço), veículo, verificação e envio de
 * documentos. Nenhuma tela monta o próprio cliente.
 *
 * CONTA NÃO É CADASTRO. A conta (identidade, B2) é de quem entra no app; o cadastro de motorista é esta outra etapa, e
 * só existe para a conta ligada a uma candidatura APROVADA de mesmo e-mail (N3, `linkApplication`).
 *
 * **O modo segue `identity.mode`** (nunca um mode.ts próprio: cadastro é da CONTA, não da simulação de corrida) —
 * `mock` roda sobre `createMockDriverOnboarding` (uma instância por carregamento de página, como a sessão simulada);
 * `http` roda sobre os adaptadores reais do pacote (`createDriverOnboardingHttpAdapter`/`createDocumentUploadHttpAdapter`,
 * D4), com o MESMO `EXPO_PUBLIC_API_URL`/`allowInsecureHttp` que a identidade usa (mesma API, rota diferente por
 * dentro) — nunca existe mais 1 `.env` ou módulo de modo para isto.
 *
 * `control` (fazer o papel do revisor: `review`, `expireDocument`, `suspend`, `failNext`, `failNextUpload`) só existe
 * em `mock` — em `http` é `undefined` (quem revisa de verdade é o painel admin). As telas que usam `control` só o
 * fazem atrás de `__DEV__ && <query param>`, nunca no caminho real.
 *
 * Gancho de prova (só `__DEV__` no web, igual ao `__vuumboraIdentity`): `window.__vuumboraOnboarding` expõe a porta, o
 * `control` (quando existir) e `refresh()` para a tela reler a verificação. Nunca existe no app da loja.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import {
  createDocumentUploadHttpAdapter,
  createDriverOnboardingHttpAdapter,
  createMockDriverOnboarding,
  type DocumentUploadPort,
  type DriverOnboardingPort,
  type MockDriverOnboarding,
  type MockDriverOnboardingControl,
} from '@vuumbora/api-client/driver';
import { identity } from '../identity/identityClient';

/** Passo do progresso simulado do envio: o bastante para a barra ser vista, curto para não atrasar a prova. */
const MOCK_UPLOAD_STEP_DELAY_MS = 250;

/** O que as telas usam, nos dois modos — `control` só existe em `mock` (ver JSDoc do arquivo). */
export interface DriverOnboardingClient {
  readonly port: DriverOnboardingPort;
  readonly uploader: DocumentUploadPort;
  readonly control?: MockDriverOnboardingControl;
}

let current: DriverOnboardingClient | null = null;

/** Sempre `true` hoje (D4 tem adaptador nos dois modos) — mantido para quem já chama, e como ponto único se algum dia precisar desligar. */
export function isOnboardingAvailable(): boolean {
  return true;
}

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

function requiredAppVersion(): string {
  const version = Constants.expoConfig?.version;
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('onboardingClient (http): expoConfig.version ausente — defina "version" em apps/driver/app.json.');
  }
  return version;
}

function createHttpOnboardingClient(): DriverOnboardingClient {
  const baseUrl = requiredApiBaseUrl();
  const appVersion = requiredAppVersion();
  const allowInsecureHttp = __DEV__;
  const port = createDriverOnboardingHttpAdapter({ baseUrl, appVersion, session: identity.session, allowInsecureHttp });
  const uploader = createDocumentUploadHttpAdapter({ allowInsecureHttp });
  return { port, uploader };
}

function createMockOnboardingClient(options?: {
  readonly application?: 'approved' | 'pending' | 'none';
  readonly uploadStepDelayMs?: number;
}): MockDriverOnboarding {
  return createMockDriverOnboarding({
    uploadStepDelayMs: options?.uploadStepDelayMs ?? MOCK_UPLOAD_STEP_DELAY_MS,
    ...(options?.application !== undefined ? { application: options.application } : {}),
  });
}

export function getOnboardingClient(): DriverOnboardingClient | null {
  if (!current) current = identity.mode === 'mock' ? createMockOnboardingClient() : createHttpOnboardingClient();
  return current;
}

/**
 * Descarta o cadastro simulado: a próxima leitura começa do zero. Chamado ao sair da conta (outra conta no mesmo
 * aparelho não herda o cadastro da anterior nem o cliente http com o token dela) e pelos cenários de desenvolvimento.
 */
export function resetOnboardingClient(options?: {
  readonly application?: 'approved' | 'pending' | 'none';
  readonly uploadStepDelayMs?: number;
}): DriverOnboardingClient | null {
  current = identity.mode === 'mock' ? createMockOnboardingClient(options) : null; // http: a próxima leitura recria com a sessão (token) atual
  return current;
}

/**
 * SÓ para `devScenarios.ts` (`__DEV__`, `?devCenario=`): o mesmo reset acima, mas devolve `null` fora de `mock` (em
 * http não existe "forçar o estado de revisão" — quem revisa é o painel admin) com o tipo CONCRETO do mock
 * (`control` sempre presente), para os cenários não precisarem checar `client.control` em toda linha.
 */
export function resetMockOnboardingClient(options?: { readonly application?: 'approved' | 'pending' | 'none'; readonly uploadStepDelayMs?: number }): MockDriverOnboarding | null {
  if (identity.mode !== 'mock') return null;
  const client = createMockOnboardingClient(options);
  current = client;
  return client;
}

interface OnboardingDevHook {
  readonly client: () => DriverOnboardingClient | null;
  refresh?: () => Promise<void>;
}

/** Registra o gancho de prova (só `__DEV__` web). `refresh` é ligado pela store, que importa este módulo. */
export function registerOnboardingDevHook(refresh: () => Promise<void>): void {
  if (!__DEV__ || Platform.OS !== 'web') return;
  const hooks = globalThis as { __vuumboraOnboarding?: OnboardingDevHook };
  hooks.__vuumboraOnboarding = {
    client: () => getOnboardingClient(),
    refresh,
  };
}
