import { useEffect, useId, useState, type FormEvent } from 'react';
import { PlayCircle } from 'lucide-react';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type ApiError, type BackupOverview, type BackupRequest } from '../../api';
import { AuthAlert } from '../auth/AuthAlert';
import { StepUpDialog } from '../security/StepUpDialog';
import { NumberField } from '../dispatch/NumberField';
import { controlClass } from '../email/SettingField';
import { useBackupRequest } from '../../hooks/useBackupRequest';
import { BackupRequestNotice } from './BackupRequestNotice';
import { formatBytes } from '../../lib/format';

const HOURS = Array.from({ length: 24 }, (_, hour) => String(hour));

interface FormState {
  readonly enabled: boolean;
  readonly hourLocal: string;
  readonly retentionDays: string;
  readonly alertAfterHours: string;
  readonly includeDocuments: boolean;
}

function toFormState(overview: BackupOverview): FormState {
  return {
    enabled: overview.schedule.enabled,
    hourLocal: String(overview.schedule.hourLocal),
    retentionDays: String(overview.schedule.retentionDays),
    alertAfterHours: String(overview.schedule.alertAfterHours),
    includeDocuments: overview.schedule.includeDocuments,
  };
}

/**
 * Agendamento (uma cópia por dia, horário de Brasília) + "Fazer backup agora". Salvar o agendamento pede
 * reautenticação (contrato); rodar um backup manual NÃO pede (mesma ação que a rotina automática faz
 * sozinha, só que na hora) — o servidor recusa com `backup_incomplete` se faltar algo, e é isso que a
 * pessoa vê, sem precisar abrir o diálogo de senha para descobrir.
 */
export function BackupScheduleForm({
  overview,
  onChanged,
  onRunSettled,
}: {
  readonly overview: BackupOverview;
  readonly onChanged: (next: BackupOverview) => void;
  /** Chamado quando o pedido "Fazer backup agora" termina (sucesso ou falha) — o chamador recarrega a situação e o histórico. */
  readonly onRunSettled: () => void;
}) {
  const api = useApi();
  const baseId = useId();
  const id = (name: string) => `${baseId}-${name}`;
  const [form, setForm] = useState<FormState>(() => toFormState(overview));
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pendingInput, setPendingInput] = useState<FormState | null>(null);
  const run = useBackupRequest(onRunSettled);
  const [running, setRunning] = useState(false);

  const baseline = toFormState(overview);
  const dirty = (Object.keys(baseline) as (keyof FormState)[]).some((key) => String(form[key]) !== String(baseline[key]));
  // Só reaplica quando NÃO há edição pendente: "Fazer backup agora" (embaixo, na mesma seção) recarrega a visão geral
  // em segundo plano, e isso não pode apagar uma troca de horário/retenção que a pessoa ainda não salvou.
  useEffect(() => {
    if (!dirty) setForm(toFormState(overview));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setSaved(false);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || pendingInput) return;
    setFormError(null);
    setPendingInput(form);
  }

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'backup_incomplete' || error.kind === 'backup_service_offline') {
      setFormError(errorMessage(error));
      setPendingInput(null);
      return true;
    }
    return false;
  }

  async function handleRunNow() {
    if (running || run.pending) return;
    setRunning(true);
    run.begin(await api.backup.runBackup());
    setRunning(false);
  }

  function renderRunDone(request: BackupRequest) {
    const size = request.result && typeof request.result['sizeBytes'] === 'number' ? formatBytes(request.result['sizeBytes'] as number) : null;
    return <p>Backup concluído{size ? ` — ${size}` : ''}. Veja o detalhe em "Execuções", abaixo.</p>;
  }

  return (
    <>
      <section aria-labelledby={id('title')} className="space-y-5 rounded-xxl border border-border bg-surface p-5 sm:p-6">
        <div>
          <h2 id={id('title')} className="text-subtitle font-bold text-text">
            Agendamento
          </h2>
          <p className="mt-1 text-small text-text-secondary">Uma cópia por dia, no horário de Brasília.</p>
        </div>

        {formError && <AuthAlert kind="warning">{formError}</AuthAlert>}

        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          <label className="flex min-h-11 items-center gap-2.5">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => update('enabled', e.target.checked)}
              className="h-5 w-5 shrink-0 cursor-pointer rounded accent-cta outline-none focus-visible:ring-2 focus-visible:ring-info"
            />
            <span className="text-small font-bold text-text">Backup automático</span>
          </label>
          <p className="-mt-3 text-caption text-text-muted">{form.enabled ? 'O sistema copia sozinho todo dia, no horário escolhido.' : 'Desligado: só o botão "Fazer backup agora" gera cópia.'}</p>

          <div className="grid gap-5 sm:grid-cols-3">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={id('hour')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                Horário
              </label>
              <select id={id('hour')} value={form.hourLocal} onChange={(e) => update('hourLocal', e.target.value)} aria-describedby={id('hour-hint')} className={controlClass}>
                {HOURS.map((hour) => (
                  <option key={hour} value={hour}>
                    {hour.padStart(2, '0')}:00
                  </option>
                ))}
              </select>
              <p id={id('hour-hint')} className="text-caption text-text-muted">
                De preferência de madrugada.
              </p>
            </div>
            <NumberField label="Guardar por (dias)" hint="As cópias mais antigas são apagadas do Drive." min={1} max={365} value={form.retentionDays} onChange={(v) => update('retentionDays', v)} />
            <NumberField label="Avisar após (horas)" hint="Manda e-mail se passar disso sem cópia nova." min={25} max={720} value={form.alertAfterHours} onChange={(v) => update('alertAfterHours', v)} />
          </div>

          <label className="flex min-h-11 items-center gap-2.5">
            <input
              type="checkbox"
              checked={form.includeDocuments}
              onChange={(e) => update('includeDocuments', e.target.checked)}
              className="h-5 w-5 shrink-0 cursor-pointer rounded accent-cta outline-none focus-visible:ring-2 focus-visible:ring-info"
            />
            <span className="text-small font-medium text-text">Incluir as fotos e os documentos dos motoristas</span>
          </label>

          <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
            <button
              type="submit"
              aria-disabled={!dirty || pendingInput !== null}
              onClick={(e) => {
                if (!dirty || pendingInput !== null) e.preventDefault();
              }}
              className="flex h-12 items-center justify-center rounded-xl bg-cta px-6 text-body font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-cta"
            >
              Salvar agendamento
            </button>
            <p role="status" className="text-small font-medium text-text-secondary">
              {saved ? 'Agendamento salvo.' : dirty ? 'Há alterações não salvas.' : ''}
            </p>
          </div>
        </form>

        <div className="space-y-3 border-t border-border pt-5">
          <button
            type="button"
            aria-disabled={running || run.pending}
            onClick={(e) => {
              if (running || run.pending) e.preventDefault();
              else void handleRunNow();
            }}
            className="flex h-12 items-center justify-center gap-2 rounded-xl border border-border-control bg-surface px-5 text-body font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-surface"
          >
            <PlayCircle className="h-4 w-4" aria-hidden="true" />
            Fazer backup agora
          </button>
          <BackupRequestNotice request={run.request} error={run.error} onDismiss={run.clear} renderDone={renderRunDone} />
        </div>
      </section>

      {pendingInput && (
        <StepUpDialog
          title="Confirmar o agendamento do backup"
          intro="Confirme que é você: esta configuração decide se os dados ficam copiados fora do servidor. Digite sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Confirmar e salvar"
          pendingLabel="Salvando…"
          onClose={() => setPendingInput(null)}
          run={(stepUp) =>
            api.backup.saveSchedule(
              {
                enabled: pendingInput.enabled,
                hourLocal: Number(pendingInput.hourLocal),
                retentionDays: Number(pendingInput.retentionDays),
                alertAfterHours: Number(pendingInput.alertAfterHours),
                includeDocuments: pendingInput.includeDocuments,
              },
              stepUp,
            )
          }
          onRejected={handleRejected}
          onDone={(next) => {
            setPendingInput(null);
            setSaved(true);
            onChanged(next);
          }}
        />
      )}
    </>
  );
}
