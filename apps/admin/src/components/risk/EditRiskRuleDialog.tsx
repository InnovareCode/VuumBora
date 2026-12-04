import { useId, useState, type FormEvent } from 'react';
import { useApi } from '../../context/ApiContext';
import { riskRuleRejectionMessage } from '../../lib/riskRuleFeedback';
import { Dialog } from '../Dialog';
import { StepUpDialog } from '../security/StepUpDialog';
import { AuthAlert } from '../auth/AuthAlert';
import { controlClass } from '../email/SettingField';
import {
  errorMessage,
  RISK_RULE_ACTIONS,
  RISK_RULE_ACTION_LABEL,
  RISK_RULE_CODE_LABEL,
  type ApiError,
  type RiskRule,
  type RiskRuleAction,
  type RiskRulePatchInput,
} from '../../api';

/**
 * Editar UMA regra do antifraude (A3, §A6) — só `dono` abre este diálogo (a lista já esconde o botão
 * para os demais papéis; o servidor é a proteção real). `threshold`/`windowHours`/`holdHours` nunca
 * têm valor sugerido aqui: em branco quando a regra nunca foi configurada, só o que o servidor devolveu.
 *
 * Step-up é REATIVO, não previsto: o formulário tenta salvar sem `stepUp` primeiro; só quando o
 * servidor responde `409 step_up_required` (a mudança liga uma regra `hold`) é que o `StepUpDialog`
 * abre, com o MESMO corpo da tentativa anterior — nunca decide por conta própria se vai pedir reautenticação.
 */
export function EditRiskRuleDialog({
  rule,
  onClose,
  onSaved,
  onConflict,
}: {
  readonly rule: RiskRule;
  readonly onClose: () => void;
  readonly onSaved: (next: RiskRule) => void;
  /** `409 config_conflict`: a lista inteira precisa recarregar — este diálogo só fecha e avisa. */
  readonly onConflict: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const actionId = useId();
  const thresholdId = useId();
  const windowId = useId();
  const holdId = useId();

  const [action, setAction] = useState<RiskRuleAction>(rule.action);
  const [enabled, setEnabled] = useState(rule.enabled);
  const [thresholdText, setThresholdText] = useState(rule.threshold === null ? '' : String(rule.threshold));
  const [windowHoursText, setWindowHoursText] = useState(rule.windowHours === null ? '' : String(rule.windowHours));
  const [holdHoursText, setHoldHoursText] = useState(rule.holdHours === null ? '' : String(rule.holdHours));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'threshold' | 'windowHours' | 'holdHours' | 'enabled', string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingPatch, setPendingPatch] = useState<RiskRulePatchInput | null>(null);

  const label = RISK_RULE_CODE_LABEL[rule.code];
  // A mesma regra que decide se "Ligada" pode virar true decide a dica — nunca o valor atual de `enabled`
  // (um controle cuja mudança é bloqueada nunca chegaria ao valor que liga a explicação).
  const hasThreshold = thresholdText.trim() !== '' || rule.threshold !== null;
  const hasWindow = windowHoursText.trim() !== '' || rule.windowHours !== null;
  const canEnable = hasThreshold && hasWindow;

  const dirty =
    action !== rule.action ||
    enabled !== rule.enabled ||
    thresholdText.trim() !== (rule.threshold === null ? '' : String(rule.threshold)) ||
    windowHoursText.trim() !== (rule.windowHours === null ? '' : String(rule.windowHours)) ||
    holdHoursText.trim() !== (rule.holdHours === null ? '' : String(rule.holdHours));

  function handleEnabledChange(next: boolean) {
    if (next && !canEnable) {
      setFieldErrors((errors) => ({ ...errors, enabled: 'Informe limiar e janela antes de ligar esta regra.' }));
      return;
    }
    setFieldErrors((errors) => {
      if (!('enabled' in errors)) return errors;
      const { enabled: _ignored, ...rest } = errors;
      return rest;
    });
    setEnabled(next);
  }

  function handleRejected(error: ApiError, attempted: RiskRulePatchInput): boolean {
    if (error.kind === 'conflict' && error.reason === 'config_conflict') {
      onConflict();
      return true;
    }
    if (error.kind === 'conflict' && error.reason === 'step_up_required') {
      setPendingPatch(attempted);
      return true;
    }
    const message = riskRuleRejectionMessage(error);
    if (message) {
      setFormError(message);
      return true;
    }
    return false;
  }

  function buildPatch(): RiskRulePatchInput | null {
    const patch: { action?: RiskRuleAction; enabled?: boolean; threshold?: number; windowHours?: number; holdHours?: number } = {};

    if (thresholdText.trim() !== '') {
      const n = Number(thresholdText);
      if (!Number.isInteger(n) || n <= 0) {
        setFieldErrors((errors) => ({ ...errors, threshold: 'Use um número inteiro maior que zero.' }));
        return null;
      }
      if (n !== rule.threshold) patch.threshold = n;
    }
    if (windowHoursText.trim() !== '') {
      const n = Number(windowHoursText);
      if (!Number.isInteger(n) || n <= 0) {
        setFieldErrors((errors) => ({ ...errors, windowHours: 'Use um número inteiro maior que zero.' }));
        return null;
      }
      if (n !== rule.windowHours) patch.windowHours = n;
    }
    if (action === 'hold') {
      if (holdHoursText.trim() === '') {
        setFieldErrors((errors) => ({ ...errors, holdHours: 'Informe por quantas horas a contenção dura (1 a 168).' }));
        return null;
      }
      const n = Number(holdHoursText);
      if (!Number.isInteger(n) || n < 1 || n > 168) {
        setFieldErrors((errors) => ({ ...errors, holdHours: 'Use um número inteiro de 1 a 168 horas.' }));
        return null;
      }
      if (n !== rule.holdHours) patch.holdHours = n;
    }
    if (action !== rule.action) patch.action = action;
    if (enabled !== rule.enabled) patch.enabled = enabled;

    const effectiveThreshold = patch.threshold ?? rule.threshold;
    const effectiveWindowHours = patch.windowHours ?? rule.windowHours;
    const willBeEnabled = patch.enabled ?? rule.enabled;
    if (willBeEnabled && (effectiveThreshold === null || effectiveWindowHours === null)) {
      setFormError('Para ligar esta regra, informe limiar e janela antes.');
      return null;
    }

    if (Object.keys(patch).length === 0) return null;
    return { ...patch, expectedConfigVersion: rule.configVersion };
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving || pendingPatch || !dirty) return;
    setFormError(null);
    setFieldErrors({});

    const patch = buildPatch();
    if (!patch) return;

    setSaving(true);
    const result = await api.risk.updateRule(rule.code, patch);
    setSaving(false);
    if (result.ok) {
      onSaved(result.data);
      return;
    }
    if (!handleRejected(result.error, patch)) setFormError(errorMessage(result.error));
  }

  if (pendingPatch) {
    return (
      <StepUpDialog
        title={`Confirmar — ${label.title}`}
        intro={
          <>
            Esta mudança liga uma <strong className="font-bold text-text">contenção automática</strong>: a regra passa a impedir, sem
            intervenção manual, que a conta sinalizada peça ou receba corrida nova. Confirme com sua senha e o código do app autenticador.
          </>
        }
        submitLabel="Confirmar e salvar"
        pendingLabel="Salvando…"
        onClose={() => setPendingPatch(null)}
        run={(stepUp) => api.risk.updateRule(rule.code, { ...pendingPatch, stepUp })}
        onRejected={(error) => handleRejected(error, pendingPatch)}
        onDone={(next) => {
          setPendingPatch(null);
          onSaved(next);
        }}
      />
    );
  }

  return (
    <Dialog titleId={titleId} title={`Editar — ${label.title}`} onClose={onClose} busy={saving}>
      <p className="text-small text-text-secondary">{label.detects}</p>
      {formError && <AuthAlert kind="error" className="mt-4">{formError}</AuthAlert>}

      <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={actionId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
            O que esta regra faz quando dispara
          </label>
          <select id={actionId} value={action} onChange={(e) => setAction(e.target.value as RiskRuleAction)} className={controlClass}>
            {RISK_RULE_ACTIONS.map((candidate) => (
              <option key={candidate} value={candidate}>
                {RISK_RULE_ACTION_LABEL[candidate]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={thresholdId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Limiar
            </label>
            <input
              id={thresholdId}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={thresholdText}
              aria-invalid={fieldErrors.threshold ? true : undefined}
              onChange={(e) => {
                setThresholdText(e.target.value);
                setFieldErrors((errors) => {
                  if (!('threshold' in errors)) return errors;
                  const { threshold: _ignored, ...rest } = errors;
                  return rest;
                });
              }}
              className={controlClass}
              placeholder="Não configurado"
            />
            {fieldErrors.threshold ? (
              <p className="text-caption font-semibold text-danger">{fieldErrors.threshold}</p>
            ) : (
              <p className="text-caption text-text-muted">Quantas ocorrências na janela abaixo disparam a regra. Vem do servidor — nunca um valor sugerido.</p>
            )}
          </div>

          <div className="min-w-0 space-y-1.5">
            <label htmlFor={windowId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Janela (horas)
            </label>
            <input
              id={windowId}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={windowHoursText}
              aria-invalid={fieldErrors.windowHours ? true : undefined}
              onChange={(e) => {
                setWindowHoursText(e.target.value);
                setFieldErrors((errors) => {
                  if (!('windowHours' in errors)) return errors;
                  const { windowHours: _ignored, ...rest } = errors;
                  return rest;
                });
              }}
              className={controlClass}
              placeholder="Não configurado"
            />
            {fieldErrors.windowHours && <p className="text-caption font-semibold text-danger">{fieldErrors.windowHours}</p>}
          </div>
        </div>

        {action === 'hold' && (
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={holdId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Duração da contenção (horas)
            </label>
            <input
              id={holdId}
              type="number"
              inputMode="numeric"
              min={1}
              max={168}
              step={1}
              value={holdHoursText}
              aria-invalid={fieldErrors.holdHours ? true : undefined}
              onChange={(e) => {
                setHoldHoursText(e.target.value);
                setFieldErrors((errors) => {
                  if (!('holdHours' in errors)) return errors;
                  const { holdHours: _ignored, ...rest } = errors;
                  return rest;
                });
              }}
              className={controlClass}
              placeholder="Não configurado"
            />
            {fieldErrors.holdHours ? (
              <p className="text-caption font-semibold text-danger">{fieldErrors.holdHours}</p>
            ) : (
              <p className="text-caption text-text-muted">De 1 a 168 horas (uma semana, teto do banco). "Conter" bloqueia corrida nova por este tempo.</p>
            )}
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-elevated px-4 py-3">
          <input
            id={`${actionId}-enabled`}
            type="checkbox"
            checked={enabled}
            onChange={(e) => handleEnabledChange(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 rounded-md border-border-control text-cta outline-none focus-visible:ring-2 focus-visible:ring-info"
          />
          <div className="space-y-1">
            <label htmlFor={`${actionId}-enabled`} className="text-small font-bold text-text">
              Ligada
            </label>
            <p className="text-caption text-text-muted">Regra desligada só fica registrada; não gera sinal nem contenção.</p>
            {fieldErrors.enabled && <p className="text-caption font-semibold text-danger">{fieldErrors.enabled}</p>}
          </div>
        </div>

        <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
          <button
            type="submit"
            aria-disabled={!dirty || saving}
            onClick={(e) => {
              if (!dirty || saving) e.preventDefault();
            }}
            className="flex h-11 items-center justify-center rounded-xl bg-cta text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-cta sm:flex-1"
          >
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="flex h-11 items-center justify-center rounded-xl border border-border-control text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info disabled:opacity-60 sm:flex-1"
          >
            Cancelar
          </button>
        </div>
      </form>
    </Dialog>
  );
}
