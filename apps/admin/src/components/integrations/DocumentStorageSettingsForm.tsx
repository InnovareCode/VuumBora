import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type ApiError, type DocumentStorageSettings, type DocumentStorageSettingsPatchInput } from '../../api';
import { AuthAlert } from '../auth/AuthAlert';
import { StepUpDialog } from '../security/StepUpDialog';
import { controlClass } from '../email/SettingField';
import { SecretBadge } from './SecretBadge';

type FieldName = 'endpoint' | 'region' | 'bucket' | 'accessKeyId' | 'secretAccessKey';
const FIELD_ORDER: readonly FieldName[] = ['endpoint', 'region', 'bucket', 'accessKeyId', 'secretAccessKey'];

const FIELD_ERROR: Record<FieldName, string> = {
  endpoint: 'Informe https://host, sem caminho (ex.: https://s3.magalu.com.br).',
  region: 'Região inválida (letras minúsculas, números e hífen).',
  bucket: 'Nome de bucket inválido.',
  accessKeyId: 'Chave de acesso inválida.',
  secretAccessKey: 'Chave secreta inválida.',
};

interface FormState {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly forcePathStyle: boolean;
}

function toFormState(settings: DocumentStorageSettings): FormState {
  return {
    endpoint: settings.endpoint ?? '',
    region: settings.region ?? '',
    bucket: settings.bucket ?? '',
    accessKeyId: settings.accessKeyId ?? '',
    secretAccessKey: '',
    forcePathStyle: settings.forcePathStyle,
  };
}

/**
 * Formulário do armazenamento de documentos (S3/Magalu). TODA escrita exige step-up (guarda a credencial
 * do bucket) — diferente do Mapbox, aqui não há "campo inofensivo": até trocar a região manda o conjunto
 * inteiro de volta ao bucket configurado, então qualquer alteração pede reautenticação (contrato).
 */
export function DocumentStorageSettingsForm({
  settings,
  onChanged,
  onConflict,
  onDirtyChange,
}: {
  readonly settings: DocumentStorageSettings;
  readonly onChanged: (next: DocumentStorageSettings) => void;
  readonly onConflict: () => void;
  /** Avisa a tela: o teste de conexão usa a configuração SALVA, então precisa saber que há alteração pendente. */
  readonly onDirtyChange: (dirty: boolean) => void;
}) {
  const api = useApi();
  const baseId = useId();
  const id = (name: string) => `${baseId}-${name}`;
  const refs = useRef<Partial<Record<FieldName, HTMLInputElement | null>>>({});
  const [form, setForm] = useState<FormState>(() => toFormState(settings));
  const [baseline, setBaseline] = useState<FormState>(() => toFormState(settings));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [pendingPatch, setPendingPatch] = useState<Omit<DocumentStorageSettingsPatchInput, 'stepUp'> | null>(null);

  const dirty =
    FIELD_ORDER.some((key) => key !== 'secretAccessKey' && form[key].trim() !== baseline[key].trim()) ||
    form.secretAccessKey !== '' ||
    form.forcePathStyle !== baseline.forcePathStyle;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setSaved(false);
    setFieldErrors((errors) => {
      if (!(key in errors)) return errors;
      const next = { ...errors };
      delete next[key as FieldName];
      return next;
    });
  }

  function buildPatch(): Omit<DocumentStorageSettingsPatchInput, 'stepUp'> | null {
    const endpointChanged = form.endpoint.trim() !== baseline.endpoint.trim();
    const regionChanged = form.region.trim() !== baseline.region.trim();
    const bucketChanged = form.bucket.trim() !== baseline.bucket.trim();
    const accessKeyIdChanged = form.accessKeyId.trim() !== baseline.accessKeyId.trim();
    const secretChanged = form.secretAccessKey !== '';
    const forcePathStyleChanged = form.forcePathStyle !== baseline.forcePathStyle;
    if (!endpointChanged && !regionChanged && !bucketChanged && !accessKeyIdChanged && !secretChanged && !forcePathStyleChanged) return null;
    return {
      ...(endpointChanged ? { endpoint: form.endpoint.trim() } : {}),
      ...(regionChanged ? { region: form.region.trim() } : {}),
      ...(bucketChanged ? { bucket: form.bucket.trim() } : {}),
      ...(accessKeyIdChanged ? { accessKeyId: form.accessKeyId.trim() } : {}),
      ...(secretChanged ? { secretAccessKey: form.secretAccessKey } : {}),
      ...(forcePathStyleChanged ? { forcePathStyle: form.forcePathStyle } : {}),
      expectedConfigVersion: settings.configVersion,
    };
  }

  function handleRejected(error: ApiError): boolean {
    if (error.kind === 'validation') {
      const names = Object.keys(error.fields).filter((name) => name !== 'stepUp');
      if (names.length === 0) return false;
      const next: Record<string, string> = {};
      for (const name of names) next[name] = FIELD_ERROR[name as FieldName] ?? 'Valor inválido.';
      setFieldErrors(next);
      const firstBad = FIELD_ORDER.find((name) => next[name]);
      if (firstBad) refs.current[firstBad]?.focus();
      setPendingPatch(null);
      return true;
    }
    if (error.kind === 'conflict' && error.reason === 'config_conflict') {
      setConflict(true);
      setPendingPatch(null);
      return true;
    }
    if (error.kind === 'encryption_unavailable') {
      setFormError(errorMessage(error));
      setPendingPatch(null);
      return true;
    }
    return false;
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (pendingPatch || !dirty) return;
    setFormError(null);
    setFieldErrors({});
    setConflict(false);
    const patch = buildPatch();
    if (!patch) return;
    // Toda escrita aqui exige step-up — nunca há um caminho "sem diálogo" como no Mapbox.
    setPendingPatch(patch);
  }

  function applySaved(next: DocumentStorageSettings) {
    setForm(toFormState(next));
    setBaseline(toFormState(next));
    setSaved(true);
    onChanged(next);
  }

  return (
    <>
      <form onSubmit={handleSubmit} noValidate className="space-y-5" aria-labelledby={id('title')}>
        <h2 id={id('title')} className="text-subtitle font-bold text-text">
          Servidor de armazenamento (S3/Magalu)
        </h2>

        {conflict && (
          <AuthAlert kind="warning">
            Outra sessão salvou esta configuração antes da sua. Para não sobrescrever o que já foi gravado, recarregue e refaça a alteração.{' '}
            <button type="button" onClick={onConflict} className="font-bold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info">
              Recarregar
            </button>
          </AuthAlert>
        )}
        {formError && <AuthAlert kind="error">{formError}</AuthAlert>}

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5 sm:col-span-2">
            <label htmlFor={id('endpoint')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Endereço do servidor (endpoint)
            </label>
            <input
              id={id('endpoint')}
              ref={(el) => {
                refs.current.endpoint = el;
              }}
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="https://s3.magalu.com.br"
              value={form.endpoint}
              onChange={(e) => update('endpoint', e.target.value)}
              aria-invalid={fieldErrors.endpoint ? true : undefined}
              aria-describedby={[fieldErrors.endpoint ? id('endpoint-error') : null, id('endpoint-hint')].filter(Boolean).join(' ')}
              className={controlClass}
            />
            {fieldErrors.endpoint && (
              <p id={id('endpoint-error')} className="text-caption font-semibold text-danger">
                {fieldErrors.endpoint}
              </p>
            )}
            <p id={id('endpoint-hint')} className="text-caption text-text-muted">
              https://host, sem caminho — o endereço do provedor compatível com S3.
            </p>
          </div>

          <div className="min-w-0 space-y-1.5">
            <label htmlFor={id('region')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Região
            </label>
            <input
              id={id('region')}
              ref={(el) => {
                refs.current.region = el;
              }}
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="br-se1"
              value={form.region}
              onChange={(e) => update('region', e.target.value)}
              aria-invalid={fieldErrors.region ? true : undefined}
              aria-describedby={fieldErrors.region ? id('region-error') : undefined}
              className={controlClass}
            />
            {fieldErrors.region && (
              <p id={id('region-error')} className="text-caption font-semibold text-danger">
                {fieldErrors.region}
              </p>
            )}
          </div>

          <div className="min-w-0 space-y-1.5">
            <label htmlFor={id('bucket')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Bucket
            </label>
            <input
              id={id('bucket')}
              ref={(el) => {
                refs.current.bucket = el;
              }}
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="vuumbora-documentos"
              value={form.bucket}
              onChange={(e) => update('bucket', e.target.value)}
              aria-invalid={fieldErrors.bucket ? true : undefined}
              aria-describedby={fieldErrors.bucket ? id('bucket-error') : undefined}
              className={controlClass}
            />
            {fieldErrors.bucket && (
              <p id={id('bucket-error')} className="text-caption font-semibold text-danger">
                {fieldErrors.bucket}
              </p>
            )}
          </div>

          <div className="min-w-0 space-y-1.5">
            <label htmlFor={id('accessKeyId')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Chave de acesso
            </label>
            <input
              id={id('accessKeyId')}
              ref={(el) => {
                refs.current.accessKeyId = el;
              }}
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={form.accessKeyId}
              onChange={(e) => update('accessKeyId', e.target.value)}
              aria-invalid={fieldErrors.accessKeyId ? true : undefined}
              aria-describedby={fieldErrors.accessKeyId ? id('accessKeyId-error') : undefined}
              className={controlClass}
            />
            {fieldErrors.accessKeyId && (
              <p id={id('accessKeyId-error')} className="text-caption font-semibold text-danger">
                {fieldErrors.accessKeyId}
              </p>
            )}
          </div>

          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <label htmlFor={id('secretAccessKey')} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                Chave secreta
              </label>
              <SecretBadge state={settings.secretAccessKey} />
            </div>
            <input
              id={id('secretAccessKey')}
              ref={(el) => {
                refs.current.secretAccessKey = el;
              }}
              type="password"
              autoComplete="new-password"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={settings.secretAccessKey === 'set' ? '•••••••••••••••••••• (salva — digite só para trocar)' : ''}
              value={form.secretAccessKey}
              onChange={(e) => update('secretAccessKey', e.target.value)}
              aria-invalid={fieldErrors.secretAccessKey ? true : undefined}
              aria-describedby={id('secretAccessKey-note')}
              className={controlClass}
            />
            {fieldErrors.secretAccessKey ? (
              <p id={id('secretAccessKey-note')} className="text-caption font-semibold text-danger">
                {fieldErrors.secretAccessKey}
              </p>
            ) : (
              <p id={id('secretAccessKey-note')} className="text-caption text-text-muted">
                Em branco mantém a salva; o valor nunca volta a ser exibido.
              </p>
            )}
          </div>

          <label className="flex min-h-11 items-center gap-2.5 sm:col-span-2">
            <input
              type="checkbox"
              checked={form.forcePathStyle}
              onChange={(e) => update('forcePathStyle', e.target.checked)}
              className="h-5 w-5 rounded border-border-control text-cta-pressed outline-none focus-visible:ring-2 focus-visible:ring-info"
            />
            <span className="text-small font-medium text-text">
              Endereço no estilo "caminho" (ex.: <code className="font-mono text-caption">host/bucket</code> em vez de{' '}
              <code className="font-mono text-caption">bucket.host</code>) — exigido por alguns provedores compatíveis com S3.
            </span>
          </label>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
          <button
            type="submit"
            aria-disabled={!dirty || pendingPatch !== null}
            onClick={(e) => {
              if (!dirty || pendingPatch !== null) e.preventDefault();
            }}
            className="flex h-12 items-center justify-center rounded-xl bg-cta px-6 text-body font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-cta"
          >
            Salvar
          </button>
          <p role="status" className="text-small font-medium text-text-secondary">
            {saved ? 'Configuração salva.' : dirty ? 'Há alterações não salvas.' : ''}
          </p>
        </div>
        <p className="text-caption text-text-muted">Para salvar, pedimos a sua senha de acesso ao painel e o código do app autenticador.</p>
      </form>

      {pendingPatch && (
        <StepUpDialog
          title="Confirmar alteração do armazenamento"
          intro="Confirme que é você: esta credencial dá acesso aos documentos dos motoristas. Sua senha de acesso ao painel e o código do app autenticador."
          submitLabel="Confirmar e salvar"
          pendingLabel="Salvando…"
          onClose={() => setPendingPatch(null)}
          run={(stepUp) => api.integrations.saveDocumentStorage({ ...pendingPatch, stepUp })}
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
