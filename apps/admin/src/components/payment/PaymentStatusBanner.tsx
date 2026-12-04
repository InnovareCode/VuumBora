import { AlertTriangle, CheckCircle2, FlaskConical } from 'lucide-react';
import type { PaymentSettingsView } from '../../api';

/** Mesmo vocabulário de `ProviderForChargeFailureReason` (`apps/api/src/payments/gateway-config.ts`). */
const REASON_LABEL: Record<string, string> = {
  family_none: 'família desligada (nenhum provedor roteado)',
  provider_unregistered: 'provedor roteado sem adaptador no código',
  row_missing: 'provedor roteado ainda sem credencial salva',
  sandbox_on_production_instance: 'ambiente homologação numa instância de produção (não cobra)',
  credential_missing: 'falta a chave de acesso ou do webhook',
  credential_unreadable: 'credencial salva está ilegível (chave de cifra do servidor mudou)',
  encryption_unavailable: 'servidor sem chave de cifra configurada',
  db_unavailable: 'banco de dados indisponível no momento',
};

function reasonText(reason: string): string {
  const [family, code] = reason.split(':');
  const label = family === 'pix' ? 'Pix' : family === 'card' ? 'Cartão' : family;
  return `${label}: ${REASON_LABEL[code ?? ''] ?? code ?? reason}`;
}

/**
 * Honestidade permanente sobre o estado de cobrança — pedido explícito do Atlas: hoje só existe o
 * provedor FAKE (homologação) e NENHUMA cobrança real acontece, com ou sem credencial salva. O aviso
 * fica visível sempre, não só quando algo falha, para nunca deixar o operador supor que salvar aqui liga
 * cobrança de verdade.
 */
export function PaymentStatusBanner({ runtime }: { readonly runtime: PaymentSettingsView['runtime'] }) {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2.5 rounded-xxl border border-info/30 bg-info/10 px-4 py-4 text-small text-text-secondary sm:px-5">
        <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-info" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="font-bold text-text">Nenhuma cobrança real acontece ainda</p>
          <p>
            Hoje só existe o provedor <strong className="font-bold text-text">FAKE (homologação)</strong> — ele serve para testar o fluxo de
            configuração, nunca processa um pagamento de verdade. Comissão, split e cobrança real entram quando o provedor definitivo for escolhido.
          </p>
        </div>
      </div>

      {runtime.billingAvailable ? (
        <div className="flex items-start gap-2.5 rounded-xxl border border-success/30 bg-success/10 px-4 py-3 text-small text-text">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          <p>Ao menos uma família de pagamento tem um provedor roteado e com credencial salva (ver nota acima: ainda nenhum cobra de verdade).</p>
        </div>
      ) : (
        <div className="flex items-start gap-2.5 rounded-xxl border border-warning/40 bg-warning/10 px-4 py-3 text-small text-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="font-bold">Nenhuma família de pagamento está pronta para cobrar hoje.</p>
            {runtime.reasons.length > 0 && (
              <ul className="list-inside list-disc space-y-0.5">
                {runtime.reasons.map((reason) => (
                  <li key={reason}>{reasonText(reason)}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {!runtime.productionInstance && (
        <p className="text-caption text-text-muted">Esta instância não é de produção — o ambiente "Produção" não pode ser selecionado aqui (regra do fornecedor, FC6).</p>
      )}
    </div>
  );
}
