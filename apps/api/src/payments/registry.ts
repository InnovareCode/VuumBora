/**
 * Registro de provedores de pagamento (CFG-F3, §3.4) — o ÚNICO lugar que conhece todos os `ProviderId`
 * com adaptador escrito. Fora daqui, nenhum código decide comportamento por `provider === 'X'` (regra #2
 * da fronteira): a rota/serviço consulta o registro, nunca um `switch` próprio.
 *
 * Só `FAKE` está registrado nesta fatia — `MERCADO_PAGO`/`PAGARME`/`EFI` entram quando o dono decidir
 * (DZ-01) e o adaptador real for escrito (F5). Até então, `getProviderDefinition` devolve `undefined`
 * para eles, e a rota responde `404 provider_unknown` (nunca cria linha para provedor que o código não cobra).
 */
import { createFakeProvider } from './adapters/fake.js';
import type { GatewayCredentials, PaymentProvider } from './port.js';
import type { PaymentEnvironment, ProviderId } from './vocabulary.js';

export interface ProviderDefinition {
  readonly id: ProviderId;
  readonly displayName: string;
  /** Capacidade DECLARADA pelo adaptador (independe de ter credencial salva) — o que o painel mostra em `serves`. */
  readonly serves: { readonly pix: boolean; readonly card: boolean };
  create(environment: PaymentEnvironment, credentials: GatewayCredentials): PaymentProvider;
}

const REGISTRY = new Map<ProviderId, ProviderDefinition>([
  [
    'FAKE',
    {
      id: 'FAKE',
      displayName: 'FAKE (homologação)',
      serves: { pix: true, card: true },
      create: createFakeProvider,
    },
  ],
]);

export function getProviderDefinition(id: string): ProviderDefinition | undefined {
  return REGISTRY.get(id as ProviderId);
}

export function listProviderDefinitions(): readonly ProviderDefinition[] {
  return [...REGISTRY.values()];
}
