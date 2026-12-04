/**
 * Lê/cacheia/decifra a configuração do gateway (CFG-F3, §3.4 e §4 de
 * `docs/arquitetura-configuracao-painel.md`). Hoje "cacheia" é leitura fresca a cada chamada — IGUAL ao
 * padrão de `dispatch_settings`/`ride_categories` (sem TTL): o cache-aside com TTL de 30 s que `geo-runtime.ts`
 * e `document-storage-runtime.ts` implementam só se justifica quando existe um CONSUMIDOR de alta frequência
 * (despacho, busca); `providerForCharge` ainda não tem nenhum (a cobrança é F6) — decisão igual à do worker
 * NÃO vivificado na rodada anterior deste documento: declarar a peça, adiar o polimento sem consumidor real.
 *
 * `providerForCharge` é o `provedorParaCobrar` do Moda Shop (tabela §3.4): resolve a família roteada
 * (`payment_settings`) para UM `PaymentProvider` pronto para cobrar, falhando fechado em toda situação do
 * §6 (FC1/FC2/FC5/FC7/FC8) — provado aqui com o adaptador FAKE, sem esperar a escolha do gateway (DZ-01).
 */
import type { Pool } from 'pg';
import type { SecretState } from '../domain/admin-operations-settings.js';
import { decryptSecret } from '../lib/secret-box.js';
import {
  findPaymentGatewayConfig,
  findPaymentSettings,
  type PaymentGatewayConfigRow,
} from '../repositories/payment-gateway-repository.js';
import type { GatewayCredentials, PaymentProvider } from './port.js';
import { getProviderDefinition } from './registry.js';
import { NO_PROVIDER, normalizeEnvironment, type PaymentEnvironment, type PaymentFamily } from './vocabulary.js';

/** AAD por slot (§4.2): `vb:payment:<PROVIDER>:<ENV>:<campo>` — copiar o cifrado do sandbox para produção não decifra. */
export function paymentSecretAad(provider: string, environment: PaymentEnvironment, field: 'access_token' | 'webhook_secret'): string {
  return `vb:payment:${provider}:${environment}:${field}`;
}

export interface GatewayCredentialsView {
  readonly accessToken: SecretState;
  readonly webhookSecret: SecretState;
  /** Nunca cifrada (vai ao app para tokenizar cartão) — o valor mesmo, não um estado. */
  readonly publicKey: string | null;
}

function fieldState(ciphertext: string | null, key: Buffer | null, aad: string): SecretState {
  if (ciphertext === null) return 'missing';
  if (!key) return 'unreadable';
  try {
    decryptSecret(ciphertext, key, aad);
    return 'set';
  } catch {
    return 'unreadable';
  }
}

/** Visão para o painel (`GET /settings/payment`) — estado de cada campo, nunca o valor. */
export function gatewayCredentialsView(row: PaymentGatewayConfigRow, environment: PaymentEnvironment, encryptionKey: Buffer | null): GatewayCredentialsView {
  const isProduction = environment === 'PRODUCTION';
  return {
    accessToken: fieldState(isProduction ? row.prodAccessTokenEnc : row.testAccessTokenEnc, encryptionKey, paymentSecretAad(row.provider, environment, 'access_token')),
    webhookSecret: fieldState(isProduction ? row.prodWebhookSecretEnc : row.testWebhookSecretEnc, encryptionKey, paymentSecretAad(row.provider, environment, 'webhook_secret')),
    publicKey: isProduction ? row.prodPublicKey : row.testPublicKey,
  };
}

export type DecryptGatewayCredentialsOutcome =
  | { readonly kind: 'ok'; readonly credentials: GatewayCredentials }
  | { readonly kind: 'missing'; readonly missing: readonly string[] }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'encryption_unavailable' };

/** Decifra a credencial de UM ambiente — uso interno (teste de conexão, `providerForCharge`), nunca exposto à rota como está. */
export function decryptGatewayCredentials(row: PaymentGatewayConfigRow, environment: PaymentEnvironment, encryptionKey: Buffer | null): DecryptGatewayCredentialsOutcome {
  const isProduction = environment === 'PRODUCTION';
  const accessTokenEnc = isProduction ? row.prodAccessTokenEnc : row.testAccessTokenEnc;
  const webhookSecretEnc = isProduction ? row.prodWebhookSecretEnc : row.testWebhookSecretEnc;
  const publicKey = isProduction ? row.prodPublicKey : row.testPublicKey;

  const missing = [...(accessTokenEnc ? [] : ['accessToken']), ...(webhookSecretEnc ? [] : ['webhookSecret'])];
  if (missing.length > 0) return { kind: 'missing', missing };
  if (!encryptionKey) return { kind: 'encryption_unavailable' };
  try {
    const accessToken = decryptSecret(accessTokenEnc!, encryptionKey, paymentSecretAad(row.provider, environment, 'access_token'));
    const webhookSecret = decryptSecret(webhookSecretEnc!, encryptionKey, paymentSecretAad(row.provider, environment, 'webhook_secret'));
    return { kind: 'ok', credentials: { accessToken, webhookSecret, publicKey } };
  } catch {
    return { kind: 'unreadable' };
  }
}

export type ProviderForChargeFailureReason =
  | 'db_unavailable'
  | 'family_none'
  | 'provider_unregistered'
  | 'row_missing'
  | 'sandbox_on_production_instance'
  /** O espelho do de cima: linha em `PRODUCTION` rodando fora de produção (banco clonado, por exemplo). */
  | 'production_on_test_instance'
  | 'credential_missing'
  | 'credential_unreadable'
  | 'encryption_unavailable';

export type ProviderForChargeOutcome =
  | { readonly kind: 'ok'; readonly provider: PaymentProvider }
  | { readonly kind: 'unavailable'; readonly reason: ProviderForChargeFailureReason };

/**
 * `provedorParaCobrar` (§3.4): fail-closed em toda situação do §6 —
 * FC1/FC2 (banco fora ou linha ausente), FC5 (`SANDBOX` numa instância de produção), FC7 (família
 * `NONE` ou provedor sem adaptador — nunca chama o adaptador), FC8 (`environment` adulterado cai em
 * `SANDBOX`, nunca lança). Nunca lança: todo caminho de falha devolve `{ kind: 'unavailable', reason }`,
 * nunca uma exceção — quem chama (futura rota de cobrança, F6) decide o 503 a partir do motivo.
 */
export async function providerForCharge(
  pool: Pool,
  encryptionKey: Buffer | null,
  family: PaymentFamily,
  isProductionInstance: boolean,
): Promise<ProviderForChargeOutcome> {
  let selectedProviderId: string;
  try {
    const settings = await findPaymentSettings(pool);
    selectedProviderId = family === 'pix' ? settings.pixProvider : settings.cardProvider;
  } catch {
    return { kind: 'unavailable', reason: 'db_unavailable' };
  }
  if (selectedProviderId === NO_PROVIDER) return { kind: 'unavailable', reason: 'family_none' };

  const definition = getProviderDefinition(selectedProviderId);
  if (!definition || !definition.serves[family]) return { kind: 'unavailable', reason: 'provider_unregistered' };

  let row: PaymentGatewayConfigRow | null;
  try {
    row = await findPaymentGatewayConfig(pool, selectedProviderId);
  } catch {
    return { kind: 'unavailable', reason: 'db_unavailable' };
  }
  if (!row) return { kind: 'unavailable', reason: 'row_missing' };

  // FC8: valor adulterado em `environment` nunca vira cobrança de verdade — cai em SANDBOX, que a guarda abaixo recusa em produção.
  const environment = normalizeEnvironment(row.environment);
  // A guarda é SIMÉTRICA, e isso é uma correção: até 04/12 ela cobria só o FC5 (SANDBOX numa instância de
  // produção) e deixava passar o espelho — uma instância NÃO-produção com a linha em `PRODUCTION` decifrava a
  // credencial REAL e devolvia `ok`, sem aviso nenhum. A rota impede ESTA instância de criar esse estado
  // (`production_not_allowed_here`), mas não impede que ele chegue por outro caminho: clonar o banco de
  // produção para homologação com a MESMA chave de cifra (o `.env` copiado junto) basta. Hoje o estrago seria
  // pequeno, porque `PaymentProvider` só sabe testar conexão; quando a cobrança nascer, seria dinheiro de
  // verdade saindo de um ambiente de teste. Achado do Órion na auditoria de 04/12, com o caminho escrito.
  const expectedEnvironment: PaymentEnvironment = isProductionInstance ? 'PRODUCTION' : 'SANDBOX';
  if (environment !== expectedEnvironment) {
    return {
      kind: 'unavailable',
      reason: isProductionInstance ? 'sandbox_on_production_instance' : 'production_on_test_instance',
    };
  }

  const decrypted = decryptGatewayCredentials(row, environment, encryptionKey);
  if (decrypted.kind === 'missing') return { kind: 'unavailable', reason: 'credential_missing' };
  if (decrypted.kind === 'unreadable') return { kind: 'unavailable', reason: 'credential_unreadable' };
  if (decrypted.kind === 'encryption_unavailable') return { kind: 'unavailable', reason: 'encryption_unavailable' };

  return { kind: 'ok', provider: definition.create(environment, decrypted.credentials) };
}
