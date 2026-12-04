import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import { createHttpRequester } from './client';
import {
  NO_PROVIDER,
  PAYMENT_READ_ROLES,
  PAYMENT_WRITE_ROLES,
  type PaymentConnectionTestResult,
  type CredentialsRemoveInput,
  type GatewayCredentialsView,
  type PaymentEnvironment,
  type PaymentFamily,
  type PaymentSettingsView,
  type ProviderAdminView,
  type ProviderPatchInput,
  type RoutingPatchInput,
} from './paymentTypes';
import {
  parseConnectionTestResponse,
  parsePaymentSettingsResponse,
  parseProviderAdminView,
  parseRoutingResponse,
  type Parsed,
} from './paymentResponses';

/**
 * Gateway de pagamento (F3). Leitura: `dono`/`financeiro`. As três mutações (credencial, remoção de
 * credencial, roteamento) e o teste de conexão: só `dono`, sempre com step-up — ver
 * `apps/api/src/routes/admin-payment-settings-route.ts`.
 */
export interface PaymentPort {
  getAll(): Promise<Result<PaymentSettingsView>>;
  /** `404 provider_unknown`: sem adaptador no código. `409 config_conflict`: outra sessão salvou antes. `422 production_not_allowed_here` (FC6). */
  saveProvider(provider: string, patch: ProviderPatchInput): Promise<Result<ProviderAdminView>>;
  removeCredentials(provider: string, input: CredentialsRemoveInput): Promise<Result<ProviderAdminView>>;
  /** Prova que a credencial ATIVA é aceita por uma chamada real — não prova que o webhook chega nem que cobra de verdade. Limite: 10/hora. */
  testProvider(provider: string): Promise<Result<PaymentConnectionTestResult>>;
  saveRouting(patch: RoutingPatchInput): Promise<Result<{ readonly pix: string; readonly card: string; readonly configVersion: string }>>;
}

function contractMismatch(reason: string): { readonly ok: false; readonly error: { readonly kind: 'contract_mismatch' } } {
  console.error(`[admin] Resposta de pagamento incompatível com este painel (${reason}).`);
  return { ok: false, error: { kind: 'contract_mismatch' } };
}

function finish<T>(result: Result<unknown>, parse: (raw: unknown) => Parsed<T>): Result<T> {
  if (!result.ok) return result;
  const parsed = parse(result.data);
  if (!parsed.ok) return contractMismatch(parsed.reason);
  return { ok: true, data: parsed.value, origin: result.origin };
}

export function createHttpPaymentAdapter(baseUrl: string): PaymentPort {
  const request = createHttpRequester(baseUrl);
  return {
    async getAll() {
      const result = await request<unknown>({ path: '/v1/admin/settings/payment' });
      return finish(result, parsePaymentSettingsResponse);
    },
    async saveProvider(provider, patch) {
      const result = await request<unknown>({ path: `/v1/admin/settings/payment/providers/${encodeURIComponent(provider)}`, method: 'POST', body: patch });
      return finish(result, parseProviderAdminView);
    },
    async removeCredentials(provider, input) {
      const result = await request<unknown>({ path: `/v1/admin/settings/payment/providers/${encodeURIComponent(provider)}/credentials/remove`, method: 'POST', body: input });
      return finish(result, parseProviderAdminView);
    },
    async testProvider(provider) {
      const result = await request<unknown>({ path: `/v1/admin/settings/payment/providers/${encodeURIComponent(provider)}/test`, method: 'POST', body: {} });
      return finish(result, parseConnectionTestResponse);
    },
    async saveRouting(patch) {
      const result = await request<unknown>({ path: '/v1/admin/settings/payment/routing', method: 'POST', body: patch });
      return finish(result, parseRoutingResponse);
    },
  };
}

export interface MockPaymentOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const VALIDATION_STEP_UP: ApiError = { kind: 'validation', fields: { stepUp: 'Exigido.' } };
const PROVIDER_UNKNOWN: ApiError = { kind: 'payment_provider_unknown' };
const PRODUCTION_NOT_ALLOWED: ApiError = { kind: 'payment_production_not_allowed' };

/** Só FAKE está "registrado" nesta fatia — mesma régua do `payments/registry.ts` real. */
const MOCK_PROVIDER = 'FAKE';

function emptyCredentials(): GatewayCredentialsView {
  return { accessToken: 'missing', webhookSecret: 'missing', publicKey: null };
}

interface MockProviderRow {
  environment: PaymentEnvironment;
  credentials: { production: GatewayCredentialsView; sandbox: GatewayCredentialsView };
  statementDescriptor: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  configVersion: string | null;
}

function seedProvider(): MockProviderRow {
  return { environment: 'SANDBOX', credentials: { production: emptyCredentials(), sandbox: emptyCredentials() }, statementDescriptor: null, updatedAt: null, updatedBy: null, configVersion: null };
}

function toView(row: MockProviderRow): ProviderAdminView {
  return {
    provider: MOCK_PROVIDER,
    displayName: 'FAKE (homologação)',
    registered: true,
    serves: { pix: true, card: true },
    environment: row.environment,
    credentials: row.credentials,
    statementDescriptor: row.statementDescriptor,
    effectiveStatementDescriptor: row.statementDescriptor ?? 'VUUMBORA',
    webhookUrl: `/v1/payments/webhooks/${MOCK_PROVIDER}`,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    configVersion: row.configVersion,
  };
}

/** Mesmo raciocínio de `readinessMissing` no serviço real: o que falta para ESTA família cobrar com este provedor. */
function readinessMissing(provider: string, row: MockProviderRow, family: PaymentFamily): readonly string[] {
  if (provider !== MOCK_PROVIDER) return ['registered'];
  const slot = row.environment === 'PRODUCTION' ? 'production' : 'sandbox';
  const credentials = row.credentials[slot];
  const missing: string[] = [];
  if (credentials.accessToken === 'missing') missing.push(`${slot}.accessToken`);
  if (credentials.webhookSecret === 'missing') missing.push(`${slot}.webhookSecret`);
  if (credentials.accessToken === 'unreadable' || credentials.webhookSecret === 'unreadable') missing.push(`${slot}.unreadable`);
  return missing;
}

/**
 * Mock explícito. Simula ESTADO de verdade (papel, step-up, concorrência otimista, FC6) — mesmo nível de
 * `createMockIntegrationsAdapter`. O TESTE DE CONEXÃO nunca finge "reachable": rede real não existe em
 * modo demonstração — mesma regra de honestidade por modo já aplicada ao `MockBadge`/Mapa/Armazenamento.
 * Instância sempre NÃO-produção (mock é sempre ambiente de desenvolvimento) — `PRODUCTION` é sempre recusado,
 * igual uma instância real de homologação.
 */
export function createMockPaymentAdapter(options: MockPaymentOptions): PaymentPort {
  const now = options.now ?? (() => Date.now());
  const provider = seedProvider();
  let pixProvider: string = NO_PROVIDER;
  let cardProvider: string = NO_PROVIDER;
  let routingVersion = '1';

  function canRead(): boolean {
    return PAYMENT_READ_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }
  function isOwner(): boolean {
    return PAYMENT_WRITE_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }
  function conflict(expected: string | undefined, current: string | null): boolean {
    return expected !== undefined && expected !== (current ?? '');
  }
  function testUnavailable(): ApiError {
    return { kind: 'unknown', message: 'O teste de conexão só funciona com a API real (modo demonstração não chama o fornecedor de pagamento).' };
  }
  function billingAvailability(): { readonly billingAvailable: boolean; readonly reasons: readonly string[] } {
    const reasons: string[] = [];
    let billingAvailable = false;
    for (const [family, selected] of [['pix', pixProvider], ['card', cardProvider]] as const) {
      if (selected === NO_PROVIDER) {
        reasons.push(`${family}:family_none`);
        continue;
      }
      const missing = readinessMissing(selected, provider, family);
      if (missing.length === 0) billingAvailable = true;
      else reasons.push(`${family}:credential_missing`);
    }
    return { billingAvailable, reasons };
  }

  return {
    async getAll() {
      if (!canRead()) return { ok: false, error: FORBIDDEN };
      const { billingAvailable, reasons } = billingAvailability();
      return {
        ok: true,
        data: {
          routing: { pix: pixProvider, card: cardProvider, configVersion: routingVersion },
          runtime: { productionInstance: false, billingAvailable, reasons },
          providers: [toView(provider)],
        },
        origin: 'mock',
      };
    },
    async saveProvider(requestedProvider, patch) {
      if (!isOwner()) return { ok: false, error: FORBIDDEN };
      if (requestedProvider !== MOCK_PROVIDER) return { ok: false, error: PROVIDER_UNKNOWN };
      if (patch.environment === 'PRODUCTION') return { ok: false, error: PRODUCTION_NOT_ALLOWED };
      if (!patch.stepUp) return { ok: false, error: VALIDATION_STEP_UP };
      if (conflict(patch.expectedConfigVersion, provider.configVersion)) return { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } };

      if (patch.environment !== undefined) provider.environment = patch.environment;
      if (patch.statementDescriptor !== undefined) provider.statementDescriptor = patch.statementDescriptor;
      for (const slot of ['production', 'sandbox'] as const) {
        const slotPatch = patch.credentials?.[slot];
        if (!slotPatch) continue;
        if (slotPatch.accessToken !== undefined) provider.credentials[slot] = { ...provider.credentials[slot], accessToken: 'set' };
        if (slotPatch.webhookSecret !== undefined) provider.credentials[slot] = { ...provider.credentials[slot], webhookSecret: 'set' };
        if (slotPatch.publicKey !== undefined) provider.credentials[slot] = { ...provider.credentials[slot], publicKey: slotPatch.publicKey };
      }
      provider.updatedAt = new Date(now()).toISOString();
      provider.updatedBy = 'mock-dono';
      provider.configVersion = String(Number(provider.configVersion ?? '0') + 1);
      return { ok: true, data: toView(provider), origin: 'mock' };
    },
    async removeCredentials(requestedProvider, input) {
      if (!isOwner()) return { ok: false, error: FORBIDDEN };
      if (requestedProvider !== MOCK_PROVIDER) return { ok: false, error: PROVIDER_UNKNOWN };
      if (!input.stepUp) return { ok: false, error: VALIDATION_STEP_UP };
      if (provider.configVersion === null) return { ok: false, error: { kind: 'not_found' } };
      if (conflict(input.expectedConfigVersion, provider.configVersion)) return { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } };

      const slot = input.environment === 'PRODUCTION' ? 'production' : 'sandbox';
      const next = { ...provider.credentials[slot] };
      for (const field of input.fields) {
        if (field === 'publicKey') next.publicKey = null;
        else next[field] = 'missing';
      }
      provider.credentials[slot] = next;
      provider.updatedAt = new Date(now()).toISOString();
      provider.updatedBy = 'mock-dono';
      provider.configVersion = String(Number(provider.configVersion) + 1);
      return { ok: true, data: toView(provider), origin: 'mock' };
    },
    async testProvider(requestedProvider) {
      if (!isOwner()) return { ok: false, error: FORBIDDEN };
      if (requestedProvider !== MOCK_PROVIDER) return { ok: false, error: PROVIDER_UNKNOWN };
      const slot = provider.environment === 'PRODUCTION' ? 'production' : 'sandbox';
      const credentials = provider.credentials[slot];
      if (credentials.accessToken === 'missing' || credentials.webhookSecret === 'missing') {
        const missing = [...(credentials.accessToken === 'missing' ? ['accessToken'] : []), ...(credentials.webhookSecret === 'missing' ? ['webhookSecret'] : [])];
        return { ok: false, error: { kind: 'payment_not_configured', missing } };
      }
      return { ok: false, error: testUnavailable() };
    },
    async saveRouting(patch) {
      if (!isOwner()) return { ok: false, error: FORBIDDEN };
      if (!patch.stepUp) return { ok: false, error: VALIDATION_STEP_UP };
      if (conflict(patch.expectedConfigVersion, routingVersion)) return { ok: false, error: { kind: 'conflict', reason: 'config_conflict' } };

      for (const [family, selected] of [['pix', patch.pix], ['card', patch.card]] as const) {
        if (selected === undefined || selected === NO_PROVIDER) continue;
        if (selected !== MOCK_PROVIDER) return { ok: false, error: { kind: 'payment_provider_not_ready', family, provider: selected, missing: ['registered'] } };
        const missing = readinessMissing(selected, provider, family);
        if (missing.length > 0) return { ok: false, error: { kind: 'payment_provider_not_ready', family, provider: selected, missing } };
      }

      if (patch.pix !== undefined) pixProvider = patch.pix;
      if (patch.card !== undefined) cardProvider = patch.card;
      routingVersion = String(Number(routingVersion) + 1);
      return { ok: true, data: { pix: pixProvider, card: cardProvider, configVersion: routingVersion }, origin: 'mock' };
    },
  };
}
