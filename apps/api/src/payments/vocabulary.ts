/**
 * Vocabulário do gateway de pagamento (CFG-F3, `docs/arquitetura-configuracao-painel.md` §3.4) — os
 * tipos que a porta, o registro e os adaptadores compartilham. Mesma arquitetura do Moda Shop
 * (`backend/src/lib/gateway-config.ts`), em inglês (como o resto da API), comentários em português.
 *
 * Corte de escopo DELIBERADO desta fatia (CFG-F3, pedido do Atlas): aqui mora só o vocabulário de
 * CONFIGURAÇÃO e CONEXÃO (o que o painel precisa para cadastrar credencial e testar). `ChargeIntent`,
 * `PaymentStatus` de cobrança real, `interpretNotification`/webhook e `refund()` dependem da escolha do
 * gateway (DZ-01) e das regras de dinheiro (JU-01..05, DD-08, decisão 7) — ficam para F5/F6, quando o
 * dono decidir. Construir esses tipos agora sem nenhum consumidor real (nenhuma rota de cobrança existe
 * ainda) seria código sem teste que prova nada — o oposto do que a porta pede.
 */

/** Só entra aqui quem tem adaptador escrito em `payments/adapters/` (regra #2 da fronteira, §3.4). */
export type ProviderId = 'MERCADO_PAGO' | 'PAGARME' | 'EFI' | 'FAKE';

export type PaymentEnvironment = 'SANDBOX' | 'PRODUCTION';

/** Família de pagamento roteada em `payment_settings` — `pix_provider`/`card_provider` (0041). */
export type PaymentFamily = 'pix' | 'card';

/** `'NONE'` é a família desligada (escolha comercial legítima, §2.3) — nunca bate com nenhum `ProviderId`. */
export const NO_PROVIDER = 'NONE';

/**
 * Dado adulterado ou ainda não migrado para o enum fechado (FC8, §6): nunca lançar, sempre cair no lado
 * seguro. Qualquer valor que não seja exatamente `'PRODUCTION'` é tratado como `'SANDBOX'` — que é o
 * ambiente que NUNCA autoriza cobrar de verdade numa instância de produção (FC5).
 */
export function normalizeEnvironment(value: string): PaymentEnvironment {
  return value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
}

/** Motivo seguro de falha do teste de conexão (nunca o corpo da resposta do fornecedor, nunca a credencial). */
export type GatewayTestFailureReason = 'invalid_credential' | 'network' | 'timeout' | 'bad_response' | 'unknown';

export class PaymentGatewayError extends Error {
  constructor(
    public readonly reason: GatewayTestFailureReason,
    message: string,
  ) {
    super(message);
    this.name = 'PaymentGatewayError';
  }
}
