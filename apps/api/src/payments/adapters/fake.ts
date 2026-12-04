/**
 * Adaptador FAKE (CFG-F3) — único provedor registrado antes da escolha do gateway (DZ-01). Determinístico
 * de propósito, para a homologação e os testes do painel rodarem o fluxo de cadastro/teste de conexão
 * inteiro sem rede nem segredo real.
 *
 * `FAKE_INVALID_CREDENTIAL_SENTINEL`: valor de `accessToken` reservado para simular credencial recusada
 * (o equivalente ao 401 do Mapbox nos testes de `testGeoConnection`) — documentado aqui porque é o único
 * jeito de testar o caminho de erro sem depender de rede real nem de um fornecedor de verdade.
 */
import type { ConnectionTestResult, GatewayCredentials, PaymentProvider } from '../port.js';
import { PaymentGatewayError, type PaymentEnvironment } from '../vocabulary.js';

export const FAKE_INVALID_CREDENTIAL_SENTINEL = 'TEST_FAKE_INVALID_CREDENTIAL';

export function createFakeProvider(environment: PaymentEnvironment, credentials: GatewayCredentials): PaymentProvider {
  return {
    id: 'FAKE',
    environment,
    async testConnection(): Promise<ConnectionTestResult> {
      if (credentials.accessToken === FAKE_INVALID_CREDENTIAL_SENTINEL) {
        throw new PaymentGatewayError('invalid_credential', 'Credencial FAKE recusada (sentinela de teste).');
      }
      // Nunca deriva o rótulo do valor da credencial (evita vazar nem um fragmento do segredo).
      return { accountLabel: `FAKE ${environment === 'PRODUCTION' ? 'produção' : 'sandbox'} — conta de homologação` };
    },
  };
}
