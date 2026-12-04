import type { AdminRole } from './types';
import type { SecretState } from './integrationsTypes';

/**
 * Gateway de pagamento (F3, segunda metade de CFG-F3 — `docs/arquitetura-configuracao-painel.md` §3).
 * ESPELHO manual do contrato (`apps/api/src/routes/admin-payment-settings-route.ts` +
 * `services/admin-payment-settings-service.ts` + `domain/admin-payment-settings.ts`), mesmo motivo de
 * `integrationsTypes.ts`/`dispatchSettingsTypes.ts`: o admin é SPA separado, não importa código da API.
 *
 * Corte de escopo desta fatia (herdado da API): NADA aqui depende do gateway escolhido (DZ-01) nem das
 * regras de dinheiro — comissão, split e cobrança real ficam para F4/F5/F6. Hoje só existe o provedor
 * FAKE (homologação): nenhuma cobrança real acontece, e a tela precisa dizer isso, não escondê-lo.
 */

/** Leitura: dono e financeiro. Escrita (as três mutações): sempre `dono`, e sempre com step-up (§3.2 — aqui TODO campo é segredo, dinheiro ou roteamento). */
export const PAYMENT_READ_ROLES: readonly AdminRole[] = ['dono', 'financeiro'];
export const PAYMENT_WRITE_ROLES: readonly AdminRole[] = ['dono'];

export type PaymentEnvironment = 'SANDBOX' | 'PRODUCTION';

/** Família desligada (escolha comercial legítima) — nunca bate com nenhum provedor. */
export const NO_PROVIDER = 'NONE';

export type PaymentFamily = 'pix' | 'card';

export type CredentialField = 'accessToken' | 'webhookSecret' | 'publicKey';

export interface GatewayCredentialsView {
  readonly accessToken: SecretState;
  readonly webhookSecret: SecretState;
  /** Nunca cifrada (vai ao app para tokenizar cartão) — o valor mesmo, não um estado. */
  readonly publicKey: string | null;
}

export interface ProviderAdminView {
  readonly provider: string;
  readonly displayName: string;
  /** Existe adaptador no código — `false` é uma linha órfã (adaptador removido depois de configurado). */
  readonly registered: boolean;
  readonly serves: { readonly pix: boolean; readonly card: boolean };
  readonly environment: PaymentEnvironment;
  readonly credentials: { readonly production: GatewayCredentialsView; readonly sandbox: GatewayCredentialsView };
  readonly statementDescriptor: string | null;
  readonly effectiveStatementDescriptor: string;
  /** Caminho relativo da rota pública de webhook — a Lyra compõe com a origem conhecida da API, se precisar do link inteiro. */
  readonly webhookUrl: string;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  /** `null` = provedor ainda sem linha salva (nunca configurado) — `expectedConfigVersion` não se aplica na primeira gravação. */
  readonly configVersion: string | null;
}

export interface PaymentSettingsView {
  readonly routing: { readonly pix: string; readonly card: string; readonly configVersion: string };
  /**
   * `billingAvailable`: existe HOJE um provedor pronto para cobrar pix OU cartão (roteado + registrado +
   * credencial legível), falhando fechado em toda situação (FC1/FC2/FC5/FC7/FC8). `reasons` nomeia cada
   * família sem condição de cobrar, no formato `"<família>:<motivo>"` (ex.: `"pix:family_none"`).
   */
  readonly runtime: { readonly productionInstance: boolean; readonly billingAvailable: boolean; readonly reasons: readonly string[] };
  readonly providers: readonly ProviderAdminView[];
}

export interface CredentialSlotPatchInput {
  /** `undefined` = mantém a salva (trocar é sempre por outra, nunca "remover por aqui" — use `credentials/remove`). */
  readonly accessToken?: string;
  readonly webhookSecret?: string;
  /** `null` reseta para ausente; `undefined` mantém. */
  readonly publicKey?: string | null;
}

export interface ProviderPatchInput {
  readonly environment?: PaymentEnvironment;
  /** `null` reseta para o padrão "VUUMBORA". */
  readonly statementDescriptor?: string | null;
  readonly credentials?: {
    readonly production?: CredentialSlotPatchInput;
    readonly sandbox?: CredentialSlotPatchInput;
  };
  readonly expectedConfigVersion?: string;
  /** §3.2: toda escrita de gateway exige step-up — sempre, não condicional (diferente de despacho/categorias/geo). */
  readonly stepUp: { readonly password: string; readonly code: string };
}

export interface CredentialsRemoveInput {
  readonly environment: PaymentEnvironment;
  readonly fields: readonly CredentialField[];
  readonly expectedConfigVersion?: string;
  readonly stepUp: { readonly password: string; readonly code: string };
}

export interface RoutingPatchInput {
  readonly pix?: string;
  readonly card?: string;
  readonly expectedConfigVersion?: string;
  readonly stepUp: { readonly password: string; readonly code: string };
}

export interface PaymentConnectionTestResult {
  readonly environment: PaymentEnvironment;
  readonly accountLabel: string | null;
}
