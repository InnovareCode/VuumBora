import { useId, useState } from 'react';
import { Link2, Search } from 'lucide-react';
import { Dialog } from '../Dialog';
import { useApi } from '../../context/ApiContext';
import { privacyConflictMessage } from '../../lib/privacyFeedback';
import { errorMessage, type ConcretePrivacySubjectKind, type PrivacyRequestDetail, type PrivacySubjectLookupResult } from '../../api';

type Selected = { readonly subjectKind: ConcretePrivacySubjectKind; readonly subjectId: string } | null;

/**
 * Buscar o titular por e-mail (conta, candidatura ou lista de espera) e vincular ao pedido (§B5/§B6).
 * Dois passos num diálogo só: busca primeiro, escolha e vínculo depois — nunca vincula sem ter buscado,
 * porque o `subjectId` tem que vir de um resultado real desta chamada, nunca digitado à mão.
 */
export function LinkSubjectDialog({
  requestId,
  expectedVersion,
  onLinked,
  onForbidden,
  onConflict,
  onClose,
}: {
  readonly requestId: string;
  readonly expectedVersion: number;
  readonly onLinked: (detail: PrivacyRequestDetail) => void;
  /** 403: o acesso à fila em si caiu (ex.: sessão trocou de papel). */
  readonly onForbidden: () => void;
  /** 409 `request_closed`/`request_conflict`: outra aba mexeu primeiro — quem chama recarrega o detalhe. */
  readonly onConflict: () => void;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const emailId = useId();
  const [email, setEmail] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [result, setResult] = useState<PrivacySubjectLookupResult | null>(null);
  const [selected, setSelected] = useState<Selected>(null);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const pending = searching || linking;

  async function handleSearch() {
    const trimmed = email.trim();
    if (trimmed.length === 0 || pending) return;
    setSearching(true);
    setSearchError(null);
    setSelected(null);
    const outcome = await api.privacy.subjectLookup({ email: trimmed });
    setSearching(false);
    if (!outcome.ok) {
      setResult(null);
      setSearchError(errorMessage(outcome.error));
      return;
    }
    setResult(outcome.data);
  }

  async function handleLink() {
    if (!selected || pending) return;
    setLinking(true);
    setLinkError(null);
    const outcome = await api.privacy.linkSubject(requestId, { subjectKind: selected.subjectKind, subjectId: selected.subjectId, expectedVersion });
    setLinking(false);
    if (outcome.ok) {
      onLinked(outcome.data);
      return;
    }
    if (outcome.error.kind === 'forbidden') {
      onForbidden();
      return;
    }
    if (outcome.error.kind === 'privacy_subject_not_found') {
      setSelected(null);
      setLinkError('Este sujeito não existe mais — busque de novo.');
      return;
    }
    const conflictMessage = privacyConflictMessage(outcome.error);
    if (conflictMessage) {
      setLinkError(conflictMessage);
      onConflict();
      return;
    }
    setLinkError(errorMessage(outcome.error));
  }

  const totalMatches = result ? result.accounts.length + result.driverApplications.length + result.waitlistSignups.length : 0;

  return (
    <Dialog
      titleId={titleId}
      title="Buscar e vincular titular"
      onClose={onClose}
      busy={pending}
      footer={
        <div className="flex flex-wrap justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="min-h-11 rounded-pill px-4 py-2.5 text-small font-bold text-text-secondary outline-none transition-colors hover:text-text focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void handleLink()}
            aria-disabled={!selected || pending}
            className="flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {linking ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-cta/40 border-t-on-cta" aria-hidden="true" /> : <Link2 className="h-4 w-4" aria-hidden="true" />}
            {linking ? 'Vinculando…' : 'Vincular'}
          </button>
        </div>
      }
    >
      <p className="text-small text-text-secondary">Busque pelo e-mail que a pessoa usou para pedir — conta, candidatura de motorista ou lista de espera.</p>

      <div className="mt-4 flex gap-2">
        <div className="flex-1">
          <label htmlFor={emailId} className="sr-only">
            E-mail do titular
          </label>
          <input
            id={emailId}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSearch();
              }
            }}
            disabled={pending}
            placeholder="titular@exemplo.com"
            className="h-12 w-full rounded-xl border border-border-control bg-input px-3 text-body text-text outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>
        <button
          type="button"
          onClick={() => void handleSearch()}
          disabled={email.trim().length === 0 || pending}
          className="flex h-12 shrink-0 items-center gap-2 rounded-xl bg-elevated px-4 text-small font-bold text-text outline-none transition-colors hover:bg-border focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
        >
          {searching ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-text/30 border-t-text" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
          Buscar
        </button>
      </div>

      {searchError && (
        <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
          {searchError}
        </p>
      )}

      {result && (
        <div className="mt-4">
          {totalMatches === 0 ? (
            <p className="rounded-xl border border-border bg-elevated px-3 py-2.5 text-small text-text-secondary">Nenhum resultado para este e-mail.</p>
          ) : (
            <fieldset>
              <legend className="mb-1.5 text-caption font-semibold uppercase tracking-wide text-text-muted">Resultados ({totalMatches})</legend>
              <div className="flex flex-col gap-2">
                {result.accounts.map((match) => (
                  <SubjectOption
                    key={match.id}
                    checked={selected?.subjectKind === 'account' && selected.subjectId === match.id}
                    disabled={pending}
                    title={match.fullName}
                    subtitle={`Conta · ${match.accountType === 'passenger' ? 'passageiro' : 'motorista'} · ${match.email} · ${match.status}`}
                    onSelect={() => setSelected({ subjectKind: 'account', subjectId: match.id })}
                  />
                ))}
                {result.driverApplications.map((match) => (
                  <SubjectOption
                    key={match.id}
                    checked={selected?.subjectKind === 'driver_application' && selected.subjectId === match.id}
                    disabled={pending}
                    title={match.name}
                    subtitle={`Candidatura de motorista · ${match.email} · ${match.status}`}
                    onSelect={() => setSelected({ subjectKind: 'driver_application', subjectId: match.id })}
                  />
                ))}
                {result.waitlistSignups.map((match) => (
                  <SubjectOption
                    key={match.id}
                    checked={selected?.subjectKind === 'waitlist' && selected.subjectId === match.id}
                    disabled={pending}
                    title={match.email}
                    subtitle="Lista de espera"
                    onSelect={() => setSelected({ subjectKind: 'waitlist', subjectId: match.id })}
                  />
                ))}
              </div>
            </fieldset>
          )}
        </div>
      )}

      {linkError && (
        <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
          {linkError}
        </p>
      )}
    </Dialog>
  );
}

function SubjectOption({
  checked,
  disabled,
  title,
  subtitle,
  onSelect,
}: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly onSelect: () => void;
}) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-small ${checked ? 'border-cta-pressed/50 bg-cta/5' : 'border-border-control'} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
    >
      <input type="radio" name="privacy-subject-match" checked={checked} disabled={disabled} onChange={onSelect} className="h-4 w-4 shrink-0 accent-cta" />
      <span className="min-w-0">
        <span className="block font-semibold text-text">{title}</span>
        <span className="block text-caption text-text-secondary">{subtitle}</span>
      </span>
    </label>
  );
}
