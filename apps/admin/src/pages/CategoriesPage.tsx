import { memo, useState } from 'react';
import { CheckCircle2, Clock, ShieldAlert, Tags } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { ErrorState, LoadingState } from '../components/RequestState';
import { AuthAlert } from '../components/auth/AuthAlert';
import { EditCategoryDialog } from '../components/categories/EditCategoryDialog';
import { ToggleCategoryDialog } from '../components/categories/ToggleCategoryDialog';
import { GrantLegalClearanceDialog } from '../components/categories/GrantLegalClearanceDialog';
import { useAuth } from '../context/AuthContext';
import { useCategories } from '../hooks/useCategories';
import { formatDate } from '../lib/format';
import { errorMessage, type AdminRideCategory } from '../api';

type OpenDialog =
  | { readonly kind: 'edit'; readonly category: AdminRideCategory }
  | { readonly kind: 'toggle'; readonly category: AdminRideCategory }
  | { readonly kind: 'grant'; readonly category: AdminRideCategory };

/**
 * Categorias de corrida (G6) — dono e operação leem e editam nome/descrição/ordem; ligar/desligar e
 * conceder liberação jurídica (D-08/D-09) só o dono, com reautenticação (botões escondidos para
 * `operacao`, mesma régua do menu — o servidor é a proteção real).
 */
export function CategoriesPage() {
  const { admin } = useAuth();
  const isOwner = admin?.role === 'dono';
  const { state, patchOne, retry } = useCategories();
  const [open, setOpen] = useState<OpenDialog | null>(null);
  const [conflictNotice, setConflictNotice] = useState(false);

  function handleConflict() {
    setOpen(null);
    setConflictNotice(true);
    retry();
  }

  return (
    <Page
      width="list"
      header={<PageHeader icon={Tags} title="Categorias" description="Nome, descrição, ordem de exibição, liga/desliga e liberação jurídica de cada categoria de corrida." />}
    >
      {conflictNotice && (
        <AuthAlert kind="warning" className="mb-4">
          Outra sessão salvou uma destas categorias antes. Recarreguei a lista com o que está gravado agora.{' '}
          <button type="button" onClick={() => setConflictNotice(false)} className="font-bold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info">
            Entendi
          </button>
        </AuthAlert>
      )}

      {state.status === 'loading' && <LoadingState label="Carregando categorias…" />}
      {state.status === 'error' && <ErrorState message={errorMessage(state.error)} onRetry={retry} />}

      {state.status === 'ready' && (
        <div className="hidden overflow-x-auto rounded-xxl border border-border bg-surface md:block">
          <table className="w-full text-left text-small">
            <thead>
              <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                <th scope="col" className="px-4 py-3">Categoria</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Liberação jurídica</th>
                <th scope="col" className="px-4 py-3">Ordem</th>
                <th scope="col" className="px-4 py-3"><span className="sr-only">Ações</span></th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((item) => (
                <Row
                  key={item.slug}
                  item={item}
                  isOwner={isOwner}
                  onEdit={() => setOpen({ kind: 'edit', category: item })}
                  onToggle={() => setOpen({ kind: 'toggle', category: item })}
                  onGrant={() => setOpen({ kind: 'grant', category: item })}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {state.status === 'ready' && (
        <ul className="space-y-3 md:hidden" aria-label="Categorias de corrida">
          {state.data.map((item) => (
            <Card
              key={item.slug}
              item={item}
              isOwner={isOwner}
              onEdit={() => setOpen({ kind: 'edit', category: item })}
              onToggle={() => setOpen({ kind: 'toggle', category: item })}
              onGrant={() => setOpen({ kind: 'grant', category: item })}
            />
          ))}
        </ul>
      )}

      {open?.kind === 'edit' && (
        <EditCategoryDialog category={open.category} onClose={() => setOpen(null)} onSaved={(next) => { setOpen(null); patchOne(next); }} onConflict={handleConflict} />
      )}
      {open?.kind === 'toggle' && (
        <ToggleCategoryDialog category={open.category} onClose={() => setOpen(null)} onToggled={(next) => { setOpen(null); patchOne(next); }} onConflict={handleConflict} />
      )}
      {open?.kind === 'grant' && (
        <GrantLegalClearanceDialog category={open.category} onClose={() => setOpen(null)} onGranted={(next) => { setOpen(null); patchOne(next); }} onConflict={handleConflict} />
      )}
    </Page>
  );
}

interface RowProps {
  readonly item: AdminRideCategory;
  readonly isOwner: boolean;
  readonly onEdit: () => void;
  readonly onToggle: () => void;
  readonly onGrant: () => void;
}

function StatusBadge({ item }: { readonly item: AdminRideCategory }) {
  return (
    <span
      className={
        item.isEnabled
          ? 'inline-flex items-center rounded-pill bg-success/10 px-2.5 py-1 text-caption font-bold text-success'
          : 'inline-flex items-center rounded-pill bg-elevated px-2.5 py-1 text-caption font-bold text-text-secondary'
      }
    >
      {item.isEnabled ? 'Ligada' : 'Desligada'}
    </span>
  );
}

function LegalBadge({ item }: { readonly item: AdminRideCategory }) {
  if (!item.legalClearanceRequired) return <span className="text-caption text-text-muted">Não se aplica</span>;
  if (item.legalClearedAt === null) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-pill bg-warning/15 px-2.5 py-1 text-caption font-bold text-warning">
        <Clock className="h-3 w-3" aria-hidden="true" />
        Pendente (D-08/D-09)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-pill bg-success/10 px-2.5 py-1 text-caption font-bold text-success" title={formatDate(item.legalClearedAt)}>
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      Liberada em {formatDate(item.legalClearedAt)}
    </span>
  );
}

function Actions({ item, isOwner, onEdit, onToggle, onGrant }: RowProps & { readonly stretch?: boolean }) {
  const canGrant = isOwner && item.legalClearanceRequired && item.legalClearedAt === null;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Editar ${item.name}`}
        className="min-h-11 whitespace-nowrap rounded-pill border border-border px-4 text-caption font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
      >
        Editar
      </button>
      {isOwner && (
        <button
          type="button"
          onClick={onToggle}
          aria-label={`${item.isEnabled ? 'Desligar' : 'Ligar'} ${item.name}`}
          className={
            item.isEnabled
              ? 'min-h-11 whitespace-nowrap rounded-pill border border-danger/40 px-4 text-caption font-bold text-danger outline-none transition-colors hover:bg-danger/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info'
              : 'min-h-11 whitespace-nowrap rounded-pill border border-border px-4 text-caption font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info'
          }
        >
          {item.isEnabled ? 'Desligar' : 'Ligar'}
        </button>
      )}
      {canGrant && (
        <button
          type="button"
          onClick={onGrant}
          aria-label={`Conceder liberação jurídica a ${item.name}`}
          className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-pill border border-warning/40 px-4 text-caption font-bold text-warning outline-none transition-colors hover:bg-warning/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
        >
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          Liberar
        </button>
      )}
    </div>
  );
}

const Row = memo(function Row(props: RowProps) {
  const { item } = props;
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-4 py-3 align-middle">
        <p className="font-semibold text-text">{item.name}</p>
        <p className="text-caption text-text-secondary">{item.description}</p>
      </td>
      <td className="px-4 py-3 align-middle"><StatusBadge item={item} /></td>
      <td className="px-4 py-3 align-middle"><LegalBadge item={item} /></td>
      <td className="px-4 py-3 align-middle text-text-secondary">{item.sortOrder}</td>
      <td className="px-4 py-3 align-middle">
        <Actions {...props} />
      </td>
    </tr>
  );
});

const Card = memo(function Card(props: RowProps) {
  const { item } = props;
  return (
    <li className="rounded-xxl border border-border bg-surface p-4">
      <p className="font-semibold text-text">{item.name}</p>
      <p className="text-caption text-text-secondary">{item.description}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <StatusBadge item={item} />
        <LegalBadge item={item} />
      </div>
      <p className="mt-2 text-caption text-text-secondary">Ordem: {item.sortOrder}</p>
      <div className="mt-3 border-t border-border pt-3">
        <Actions {...props} stretch />
      </div>
    </li>
  );
});
