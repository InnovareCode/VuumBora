import { memo } from 'react';
import { AlarmClock, CheckCircle2, Clock } from 'lucide-react';
import { formatCalendarDate } from '../../lib/documentFormat';
import type { PrivacyRequestDueStatus } from '../../api';

/**
 * Selo de prazo (§B3/§B7: "lista com selo de prazo"). Nunca só cor — sempre ÍCONE + TEXTO, mesmo
 * cuidado de `DocumentReviewQueuePage`/`Deadline`. `on_time` cobre qualquer prazo além dos 3 dias de
 * `due_soon`: a tela não promete uma régua mais fina (ex. "vence hoje") que o contrato não calcula.
 *
 * `dueAt` é um DIA (meia-noite UTC do dia-limite), não um instante do relógio — `formatCalendarDate`
 * (não `formatDateTime`) evita o mesmo problema de fuso que `DriverRegistrationPanel` já corrigiu para
 * `expiresOn`: em Natal (UTC−3), `new Date(dueAt)` formatado no fuso local mostraria o dia ANTERIOR.
 */
export const DueBadge = memo(function DueBadge({ status, dueAt }: { readonly status: PrivacyRequestDueStatus; readonly dueAt: string }) {
  const day = formatCalendarDate(dueAt.slice(0, 10));
  if (status === 'overdue') {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-pill bg-danger-fill px-2.5 py-1 text-caption font-bold text-white">
        <AlarmClock className="h-3.5 w-3.5" aria-hidden="true" />
        Atrasado ({day})
      </span>
    );
  }
  if (status === 'due_soon') {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-pill bg-warning/15 px-2.5 py-1 text-caption font-bold text-warning">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        Vence em breve ({day})
      </span>
    );
  }
  return (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-pill bg-success/10 px-2.5 py-1 text-caption font-bold text-success">
      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
      No prazo ({day})
    </span>
  );
});
