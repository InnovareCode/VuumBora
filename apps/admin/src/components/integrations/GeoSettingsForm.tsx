import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { useApi } from '../../context/ApiContext';
import {
  errorMessage,
  type ApiError,
  type DirectionsProfile,
  type GeoNumberField,
  type GeoSettings,
  type GeoSettingsPatchInput,
} from '../../api';
import { AuthAlert } from '../auth/AuthAlert';
import { StepUpDialog } from '../security/StepUpDialog';
import { controlClass } from '../email/SettingField';
import { NumberField } from '../dispatch/NumberField';
import { SecretBadge } from './SecretBadge';

const MAPBOX_TOKEN_PATTERN = /^(pk|sk)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

interface FieldSpec {
  readonly key: GeoNumberField;
  readonly label: string;
  readonly hint: string;
  readonly min: number;
  readonly max: number;
}

interface Group {
  readonly title: string;
  readonly fields: readonly FieldSpec[];
}

/** Faixas = o MESMO `geoSettingsPatchSchema` da API (`apps/api/src/domain/admin-operations-settings.ts`) — pista visual, a validação de verdade é sempre do servidor. */
const GROUPS: readonly Group[] = [
  {
    title: 'Orçamento diário',
    fields: [
      { key: 'dailyBudgetGeocoding', label: 'Geocodificação (chamadas/dia)', hint: 'Teto de buscas de endereço por dia.', min: 0, max: 10_000_000 },
      { key: 'dailyBudgetSearchbox', label: 'Busca de lugar (chamadas/dia)', hint: 'Teto de autocompletar de endereço por dia.', min: 0, max: 10_000_000 },
      { key: 'dailyBudgetReverse', label: 'Geocodificação reversa (chamadas/dia)', hint: 'Teto de "qual é este endereço" por dia.', min: 0, max: 10_000_000 },
      { key: 'dailyBudgetDirections', label: 'Rotas — Directions (chamadas/dia)', hint: 'Teto de cálculo de rota/cotação por dia.', min: 0, max: 10_000_000 },
    ],
  },
  {
    title: 'Limite de busca e geocodificação',
    fields: [
      { key: 'searchPerMinute', label: 'Busca de lugar (por minuto)', hint: 'Limite por minuto, para toda a conta.', min: 0, max: 10_000 },
      { key: 'searchPerDay', label: 'Busca de lugar (por dia)', hint: 'Limite por dia, para toda a conta.', min: 0, max: 1_000_000 },
      { key: 'reversePerMinute', label: 'Geocodificação reversa (por minuto)', hint: 'Limite por minuto, para toda a conta.', min: 0, max: 10_000 },
      { key: 'reversePerDay', label: 'Geocodificação reversa (por dia)', hint: 'Limite por dia, para toda a conta.', min: 0, max: 1_000_000 },
    ],
  },
  {
    title: 'Limite de cotação',
    fields: [
      { key: 'quotesPerMinute', label: 'Cotações (por minuto)', hint: 'Limite por minuto de cálculo de preço/rota.', min: 0, max: 10_000 },
      { key: 'quotesPerDay', label: 'Cotações (por dia)', hint: 'Limite por dia de cálculo de preço/rota.', min: 0, max: 1_000_000 },
      { key: 'quoteSupplyProbePerMinute', label: 'Sondagem de disponibilidade (por minuto)', hint: 'Limite por minuto da checagem de motorista próximo na tela de preço.', min: 0, max: 10_000 },
    ],
  },
  {
    title: 'Matriz (disponibilidade na cotação)',
    fields: [
      { key: 'matrixTimeoutMs', label: 'Tempo limite da matriz (ms)', hint: 'Até quanto tempo esperar pela resposta. 100 a 5.000.', min: 100, max: 5000 },
      { key: 'matrixPerMinute', label: 'Matriz (por minuto)', hint: 'Limite por minuto, para toda a conta.', min: 0, max: 100_000 },
    ],
  },
];

const ALL_NUMBER_FIELDS: readonly GeoNumberField[] = ['timeoutMs', ...GROUPS.flatMap((g) => g.fields.map((f) => f.key))];

type FormState = Record<GeoNumberField, string> & { readonly directionsProfile: DirectionsProfile };

/** `dailyBudget*` vem de um objeto ANINHADO na resposta (`settings.dailyBudget.geocoding`), não de uma chave direta — só esses quatro precisam de leitura própria. */
function readNumberField(settings: GeoSettings, key: GeoNumberField): number {
  switch (key) {
    case 'dailyBudgetGeocoding':
      return settings.dailyBudget.geocoding;
    case 'dailyBudgetSearchbox':
      return settings.dailyBudget.searchbox;
    case 'dailyBudgetReverse':
      return settings.dailyBudget.reverse;
    case 'dailyBudgetDirections':
      return settings.dailyBudget.directions;
    default:
      return settings[key];
  }
}

function toFormState(settings: GeoSettings): FormState {
  const state = { directionsProfile: settings.directionsProfile } as FormState;
  for (const key of ALL_NUMBER_FIELDS) (state as Record<string, string>)[key] = String(readNumberField(settings, key));
  return state;
}

/**
 * Formulário do Mapbox. `cacheTtlSeconds` NUNCA aparece como campo editável — é travado em 0 pela
 * licença (§2.10.1, resultado de rota não pode ser guardado); a tela explica isso num aviso fixo, em
 * vez de deixar a pessoa tentar e levar um 422 cru. Só pede step-up quando o TOKEN é trocado (contrato:
 * os demais campos não são segredo nem mudam o que é cobrado).
 */
export function GeoSettingsForm({
  settings,
  onChanged,
  onConflict,
  onDirtyChange,
}: {
  readonly settings: GeoSettings;
  readonly onChanged: (next: GeoSettings) => void;
  readonly onConflict: () => void;
  /** Avisa a tela: o teste de conexão usa a configuração SALVA, então precisa saber que há alteração pendente. */
  readonly onDirtyChange: (dirty: boolean) => void;
}) {
  const api = useApi();
  const tokenId = useId();
  const profileId = useId();
  const refs = useRef<Partial<Record<GeoNumberField, HTMLInputElement | null>>>({});
  const tokenRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<FormState>(() => toFormState(settings));
  const [baseline, setBaseline] = useState<FormState>(() => toFormState(settings));
  const [token, setToken] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<GeoNumberField | 'serverToken', string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [pendingPatch, setPendingPatch] = useState<GeoSettingsPatchInput | null>(null);

  const dirty = token !== '' || ALL_NUMBER_FIELDS.some((key) => form[key].trim() !== baseline[key].trim()) || form.directionsProfile !== baseline.directionsProfile;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setSaved(false);
    setFieldErrors((errors) => {
      if (!(key in errors)) return errors;
      const next = { ...errors };
      delete next[key as GeoNumberField];
      return next;
    });
  }

  function buildPatch(): GeoSettingsPatchInput | null {
    const patch: Record<string, number> = {};
    for (const key of ALL_NUMBER_FIELDS) {
      if (form[key].trim() === baseline[key].trim()) continue;
      const n = Number(form[key]);
      if (!Number.isFinite(n)) {
        setFieldErrors((errors) => ({ ...errors, [key]: 'Digite um número.' }));
        refs.current[key]?.focus();
        return null;
      }
      patch[key] = n;
    }
    const profileChanged = form.directionsProfile !== baseline.directionsProfile;
    const trimmedToken = token.trim();
    if (trimmedToken !== '' && !MAPBOX_TOKEN_PATTERN.test(trimmedToken)) {
      setFieldErrors((errors) => ({ ...errors, serverToken: 'Token inválido — formato esperado: pk.… ou sk.…' }));
      tokenRef.current?.focus();
      return null;
    }
    if (Object.keys(patch).length === 0 && !profileChanged && trimmedToken === '') return null;
    return {
      ...patch,
      ...(profileChanged ? { directionsProfile: form.directionsProfile } : {}),
      ...(trimmedToken !== '' ? { serverToken: trimmedToken } : {}),
      expectedConfigVersion: settings.configVersion,
    };
  }

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'validation') {
      const next: Partial<Record<GeoNumberField | 'serverToken', string>> = {};
      let firstBad: GeoNumberField | 'serverToken' | undefined;
      for (const name of Object.keys(error.fields)) {
        if (name === 'stepUp') continue;
        if (name !== 'serverToken' && !(ALL_NUMBER_FIELDS as readonly string[]).includes(name)) continue;
        const key = name as GeoNumberField | 'serverToken';
        next[key] = key === 'serverToken' ? 'Token inválido — formato esperado: pk.… ou sk.…' : 'Fora do intervalo aceito — veja a dica abaixo do campo.';
        firstBad ??= key;
      }
      if (Object.keys(next).length > 0) {
        setFieldErrors(next);
        if (firstBad === 'serverToken') tokenRef.current?.focus();
        else if (firstBad) refs.current[firstBad]?.focus();
        setPendingPatch(null);
        return true;
      }
    }
    if (error.kind === 'conflict' && error.reason === 'config_conflict') {
      setConflict(true);
      setPendingPatch(null);
      return true;
    }
    if (error.kind === 'geo_cache_locked') {
      setFormError(errorMessage(error));
      setPendingPatch(null);
      return true;
    }
    return false;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving || pendingPatch) return;
    setFormError(null);
    setFieldErrors({});
    setConflict(false);
    const patch = buildPatch();
    if (!patch) return;
    if (patch.serverToken !== undefined) {
      // Troca de token: pede reautenticação antes de gastar a chamada (contrato — só este campo é segredo).
      setPendingPatch(patch);
      return;
    }
    setSaving(true);
    const result = await api.integrations.saveGeo(patch);
    setSaving(false);
    if (result.ok) {
      applySaved(result.data);
      return;
    }
    if (!handleRejected(result.error)) setFormError(errorMessage(result.error));
  }

  function applySaved(next: GeoSettings) {
    setForm(toFormState(next));
    setBaseline(toFormState(next));
    setToken('');
    setSaved(true);
    onChanged(next);
  }

  return (
    <>
      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {conflict && (
          <AuthAlert kind="warning">
            Outra sessão salvou esta configuração antes da sua. Para não sobrescrever o que já foi gravado, recarregue e refaça a alteração.{' '}
            <button type="button" onClick={onConflict} className="font-bold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info">
              Recarregar
            </button>
          </AuthAlert>
        )}
        {formError && <AuthAlert kind="error">{formError}</AuthAlert>}

        <div className="space-y-4">
          <h2 className="text-subtitle font-bold text-text">Acesso</h2>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <label htmlFor={tokenId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                  Token do Mapbox
                </label>
                <SecretBadge state={settings.serverToken} />
              </div>
              <input
                id={tokenId}
                ref={tokenRef}
                type="password"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={settings.serverToken === 'set' ? '•••••••••••••••••••• (salvo — digite só para trocar)' : 'pk.… ou sk.…'}
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setSaved(false);
                  setFieldErrors((errors) => {
                    if (!('serverToken' in errors)) return errors;
                    const next = { ...errors };
                    delete next['serverToken'];
                    return next;
                  });
                }}
                aria-invalid={fieldErrors.serverToken ? true : undefined}
                aria-describedby={`${tokenId}-note`}
                className={controlClass}
              />
              {fieldErrors.serverToken ? (
                <p id={`${tokenId}-note`} className="text-caption font-semibold text-danger">
                  {fieldErrors.serverToken}
                </p>
              ) : (
                <p id={`${tokenId}-note`} className="text-caption text-text-muted">
                  Trocar o token pede sua senha e o código do app autenticador. Em branco, mantém o salvo.
                </p>
              )}
            </div>

            <NumberField
              label="Tempo limite por chamada (ms)"
              hint="Até quanto tempo esperar o Mapbox responder antes de desistir. 500 a 10.000."
              error={fieldErrors.timeoutMs}
              min={500}
              max={10_000}
              value={form.timeoutMs}
              onChange={(value) => update('timeoutMs', value)}
              inputRef={(el) => {
                refs.current.timeoutMs = el;
              }}
            />

            <div className="min-w-0 space-y-1.5">
              <label htmlFor={profileId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                Perfil de rota
              </label>
              <select
                id={profileId}
                value={form.directionsProfile}
                onChange={(e) => update('directionsProfile', e.target.value as DirectionsProfile)}
                aria-describedby={`${profileId}-hint`}
                className={controlClass}
              >
                <option value="driving-traffic">Carro — com trânsito em tempo real</option>
                <option value="driving">Carro — sem trânsito em tempo real</option>
              </select>
              <p id={`${profileId}-hint`} className="text-caption text-text-muted">
                "Com trânsito" é mais preciso e é o padrão recomendado pelo Mapbox para apps de corrida.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-border bg-elevated px-4 py-3 text-caption text-text-secondary">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
            <p>
              <strong className="font-bold text-text">Cache de rota: nunca (sempre 0 s).</strong> Os termos de uso do Mapbox (§2.10.1) proíbem guardar o
              resultado de uma rota — por isso este campo não pode ser editado aqui. Não é uma limitação do painel, é a licença do fornecedor.
            </p>
          </div>
        </div>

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
            aria-disabled={!dirty || saving || pendingPatch !== null}
            onClick={(e) => {
              if (!dirty || saving || pendingPatch !== null) e.preventDefault();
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

      {pendingPatch && (
        <StepUpDialog
          title="Confirmar troca do token do Mapbox"
          intro="Confirme que é você: este token dá acesso à cotação e ao mapa do app inteiro. Sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Confirmar e salvar"
          pendingLabel="Salvando…"
          onClose={() => setPendingPatch(null)}
          run={(stepUp) => api.integrations.saveGeo({ ...pendingPatch, stepUp })}
          onRejected={handleRejected}
          onDone={(next) => {
            setPendingPatch(null);
            applySaved(next);
          }}
        />
      )}
    </>
  );
}
