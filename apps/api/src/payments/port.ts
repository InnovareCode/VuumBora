/**
 * Porta do gateway de pagamento (CFG-F3) — o que o painel precisa de um provedor para cadastrar
 * credencial e provar a conexão. Nada de `trips`, ledger ou comissão entra aqui (regra #3 da
 * fronteira, §3.4): o adaptador recebe credencial e devolve "a conta é esta" ou "a credencial falhou".
 *
 * `charge()`/`refund()`/`interpretNotification()` (cobrança de verdade) ficam para F5/F6 — ver o
 * comentário de `vocabulary.ts` sobre o corte de escopo desta fatia.
 */
import type { PaymentEnvironment, ProviderId } from './vocabulary.js';

/** Par de credencial de UM ambiente (sandbox OU produção) — exatamente o que `payment_gateway_configs` guarda por slot. */
export interface GatewayCredentials {
  readonly accessToken: string;
  readonly webhookSecret: string;
  /** Pública por definição (vai ao app para tokenizar cartão) — nunca cifrada, pode faltar. */
  readonly publicKey: string | null;
}

export interface ConnectionTestResult {
  /** Como o fornecedor chama a conta (ex.: e-mail mascarado) — ajuda o dono a ver que colou o token certo. */
  readonly accountLabel: string | null;
}

/** Instância de um provedor já amarrada a UM ambiente e UMA credencial — produzida por `registry.ts#create`. */
export interface PaymentProvider {
  readonly id: ProviderId;
  readonly environment: PaymentEnvironment;
  /** Chamada real, barata e curta — NUNCA lança por falha esperada (credencial inválida, rede); devolve ou lança `PaymentGatewayError`. */
  testConnection(): Promise<ConnectionTestResult>;
}
