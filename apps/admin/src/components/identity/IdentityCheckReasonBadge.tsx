import { AlertTriangle } from 'lucide-react';
import type { IdentityCheckReason } from '../../api';

/**
 * `passenger_report` é DESTACADO (contrato: "este destacado") — veio de um passageiro desconfiado, não
 * de rotina. `periodic` fica neutro, como as pílulas de situação de documento.
 */
export function IdentityCheckReasonBadge({ reason }: { readonly reason: IdentityCheckReason }) {
  if (reason === 'passenger_report') {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-pill bg-danger-fill px-2.5 py-1 text-caption font-bold text-white">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        Aviso de passageiro
      </span>
    );
  }
  return (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-pill border border-border px-2.5 py-1 text-caption font-bold text-text-secondary">
      De rotina
    </span>
  );
}
