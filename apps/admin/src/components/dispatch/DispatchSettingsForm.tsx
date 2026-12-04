import { useId, useRef, useState, type FormEvent } from 'react';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type AdminDispatchSettings, type ApiError, type DispatchSettingsField, type DispatchSettingsPatchInput } from '../../api';
import { AuthAlert } from '../auth/AuthAlert';
import { NumberField } from './NumberField';

interface FieldSpec {
  readonly key: DispatchSettingsField;
  readonly label: string;
  readonly hint: string;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
}

interface Group {
  readonly title: string;
  readonly fields: readonly FieldSpec[];
}

/** Faixas = o MESMO `dispatchSettingsPatchSchema` da API (`apps/api/src/domain/admin-operations-settings.ts`) — pista visual, a validação de verdade é sempre do servidor. */
const GROUPS: readonly Group[] = [
  {
    title: 'Oferta e busca',
    fields: [
      { key: 'offerTtlSeconds', label: 'Tempo de oferta (s)', hint: 'Quanto tempo o motorista tem para aceitar cada oferta. 5 a 120.', min: 5, max: 120 },
      { key: 'searchTimeoutSeconds', label: 'Janela de busca (s)', hint: 'Tempo total procurando motorista antes de desistir da corrida. 5 a 1800.', min: 5, max: 1800 },
      { key: 'missedOffersThreshold', label: 'Ofertas perdidas até ficar offline', hint: 'Recusas/expirações em sequência até o app tirar o motorista do ar. 1 a 10.', min: 1, max: 10 },
    ],
  },
  {
    title: 'Raio de busca',
    fields: [
      { key: 'initialRadiusKm', label: 'Raio inicial (km)', hint: 'Primeiro raio de busca por motorista. Até 50.', min: 0.1, max: 50, step: 0.1 },
      { key: 'maxRadiusKm', label: 'Raio máximo (km)', hint: 'Até onde a busca expande se não achar motorista. Até 50.', min: 0.1, max: 50, step: 0.1 },
      { key: 'supplyRadiusKm', label: 'Raio da cotação (km)', hint: 'Raio usado só para estimar disponibilidade na tela de preço — nunca o raio máximo real. Até 50.', min: 0.1, max: 50, step: 0.1 },
    ],
  },
  {
    title: 'Candidatos',
    fields: [
      { key: 'candidateLimit', label: 'Limite de candidatos por rodada', hint: 'Teto de motoristas buscados em cada rodada de despacho. 1 a 24.', min: 1, max: 24 },
      { key: 'supplyHighMinDrivers', label: 'Candidatos para disponibilidade "alta"', hint: 'Mínimo de motoristas próximos para a cotação mostrar disponibilidade alta. 1 a 50.', min: 1, max: 50 },
      { key: 'supplyEtaRangeWidthS', label: 'Largura da faixa de ETA (s)', hint: 'Soma ao tempo do candidato mais próximo para formar o teto do intervalo mostrado na cotação. 30 a 900.', min: 30, max: 900 },
    ],
  },
  {
    title: 'Favorito',
    fields: [
      { key: 'favoriteMaxEtaS', label: 'Janela do favorito (s)', hint: 'Até quantos segundos do embarque o motorista favorito ainda tem prioridade exclusiva. 60 a 1800.', min: 60, max: 1800 },
      { key: 'favoriteMaxMultiple', label: 'Múltiplo máximo do favorito', hint: 'O favorito só é chamado se o tempo dele não passar deste múltiplo do candidato mais próximo da fila normal. 1 a 5.', min: 1, max: 5, step: 0.1 },
    ],
  },
  {
    title: 'Cotação',
    fields: [{ key: 'quoteTtlSeconds', label: 'Validade da cotação (s)', hint: 'Por quanto tempo o preço mostrado ao passageiro continua valendo. 60 a 300.', min: 60, max: 300 }],
  },
];

const ALL_FIELDS: readonly DispatchSettingsField[] = GROUPS.flatMap((g) => g.fields.map((f) => f.key));

type FormState = Record<DispatchSettingsField, string>;

function toFormState(settings: AdminDispatchSettings): FormState {
  const state = {} as FormState;
  for (const key of ALL_FIELDS) state[key] = String(settings[key]);
  return state;
}

/**
 * Formulário de despacho. Sem reautenticação (contrato — nenhum campo aqui é segredo nem liga/desliga
 * cobrança). Manda só os campos que MUDARAM (nunca o formulário inteiro) junto com
 * `expectedConfigVersion`: um `409 config_conflict` nunca é sobrescrito calado — a tela avisa e oferece
 * recarregar, descartando o rascunho (quem salvou por último decide o que aconteceu, não quem clicou
 * primeiro em "Salvar" sem saber que já tinha mudado).
 */
export function DispatchSettingsForm({
  cityCode,
  settings,
  onChanged,
  onConflict,
}: {
  readonly cityCode: string;
  readonly settings: AdminDispatchSettings;
  readonly onChanged: (next: AdminDispatchSettings) => void;
  /** Dispara ao vir `409 config_conflict`: quem chama releia o servidor (ex.: `retry()` do hook). */
  readonly onConflict: () => void;
}) {
  const api = useApi();
  const baseId = useId();
  const refs = useRef<Partial<Record<DispatchSettingsField, HTMLInputElement | null>>>({});
  const [form, setForm] = useState<FormState>(() => toFormState(settings));
  const [baseline, setBaseline] = useState<FormState>(() => toFormState(settings));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<DispatchSettingsField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = ALL_FIELDS.some((key) => form[key].trim() !== baseline[key].trim());

  function update(key: DispatchSettingsField, value: string) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setSaved(false);
    setFieldErrors((errors) => {
      if (!(key in errors)) return errors;
      const next = { ...errors };
      delete next[key];
      return next;
    });
  }

  function buildPatch(): DispatchSettingsPatchInput | null {
    const patch: Record<string, number> = {};
    for (const key of ALL_FIELDS) {
      if (form[key].trim() === baseline[key].trim()) continue;
      const n = Number(form[key]);
      if (!Number.isFinite(n)) {
        setFieldErrors((errors) => ({ ...errors, [key]: 'Digite um número.' }));
        refs.current[key]?.focus();
        return null;
      }
      patch[key] = n;
    }
    return Object.keys(patch).length > 0 ? { ...patch, expectedConfigVersion: settings.configVersion } : null;
  }

  function handleRejected(error: ApiError): void {
    if (error.kind === 'validation') {
      const next: Partial<Record<DispatchSettingsField, string>> = {};
      let firstBad: DispatchSettingsField | undefined;
      for (const name of Object.keys(error.fields)) {
        if (!(ALL_FIELDS as readonly string[]).includes(name)) continue;
        const key = name as DispatchSettingsField;
        next[key] = 'Fora do intervalo aceito — veja a dica abaixo do campo.';
        firstBad ??= key;
      }
      if (Object.keys(next).length > 0) {
        setFieldErrors(next);
        refs.current[firstBad!]?.focus();
        return;
      }
    }
    if (error.kind === 'conflict' && error.reason === 'config_conflict') {
      setConflict(true);
      return;
    }
    setFormError(errorMessage(error));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving || !dirty) return;
    setFormError(null);
    setFieldErrors({});
    setConflict(false);
    const patch = buildPatch();
    if (!patch) return;
    setSaving(true);
    const result = await api.dispatchSettings.save(cityCode, patch);
    setSaving(false);
    if (result.ok) {
      setForm(toFormState(result.data));
      setBaseline(toFormState(result.data));
      setSaved(true);
      onChanged(result.data);
      return;
    }
    handleRejected(result.error);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      {conflict && (
        <AuthAlert kind="warning">
          Outra sessão salvou esta configuração antes da sua. Para não sobrescrever o que já foi
          gravado, recarregue e refaça a alteração.{' '}
          <button
            type="button"
            onClick={onConflict}
            className="font-bold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info"
          >
            Recarregar
          </button>
        </AuthAlert>
      )}
      {formError && <AuthAlert kind="error">{formError}</AuthAlert>}

      {GROUPS.map((group) => (
        <div key={group.title} className="space-y-4">
          <h2 className="text-subtitle font-bold text-text">{group.title}</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {group.fields.map((field) => (
              <NumberField
                key={field.key}
                label={field.label}
                hint={field.hint}
                error={fieldErrors[field.key]}
                min={field.min}
                max={field.max}
                step={field.step}
                value={form[field.key]}
                onChange={(value) => update(field.key, value)}
                inputRef={(el) => {
                  refs.current[field.key] = el;
                }}
                className="min-w-0"
              />
            ))}
          </div>
        </div>
      ))}

      <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
        <button
          type="submit"
          aria-disabled={!dirty || saving}
          onClick={(e) => {
            if (!dirty || saving) e.preventDefault();
          }}
          className="flex h-12 items-center justify-center rounded-xl bg-cta px-6 text-body font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-cta"
        >
          {saving ? 'Salvando…' : 'Salvar'}
        </button>
        <p role="status" className="text-small font-medium text-text-secondary">
          {saved ? 'Configuração salva.' : dirty ? 'Há alterações não salvas.' : ''}
        </p>
      </div>
    </form>
  );
}
