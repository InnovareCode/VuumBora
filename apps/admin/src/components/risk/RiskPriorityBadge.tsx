import { memo } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { RiskCasePriority } from '../../api';
import { RISK_CASE_PRIORITY_LABEL } from '../../api';

/**
 * Selo de prioridade (§A6: "selo de prioridade" na lista). `high` precisa ficar visível à primeira
 * vista — mesmo cuidado de `DueBadge`: ÍCONE + TEXTO, nunca só cor. `normal` é discreto de propósito,
 * para a prioridade alta ser a única coisa que chama atenção na coluna.
 */
export const RiskPriorityBadge = memo(function RiskPriorityBadge({ priority }: { readonly priority: RiskCasePriority }) {
  if (priority === 'high') {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-pill bg-danger-fill px-2.5 py-1 text-caption font-bold text-white">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        {RISK_CASE_PRIORITY_LABEL.high}
      </span>
    );
  }
  return <span className="inline-flex w-fit items-center rounded-pill border border-border px-2.5 py-1 text-caption font-semibold text-text-secondary">{RISK_CASE_PRIORITY_LABEL.normal}</span>;
});
