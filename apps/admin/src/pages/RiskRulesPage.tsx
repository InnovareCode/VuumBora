import { memo, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { ErrorState, LoadingState } from '../components/RequestState';
import { AuthAlert } from '../components/auth/AuthAlert';
import { EditRiskRuleDialog } from '../components/risk/EditRiskRuleDialog';
import { useAuth } from '../context/AuthContext';
import { useRiskRules } from '../hooks/useRiskRules';
import { formatDateTime } from '../lib/format';
import { errorMessage, RISK_RULE_ACTION_LABEL, RISK_RULE_CODE_LABEL, type RiskRule } from '../api';

/**
 * Regras do antifraude (A3, §A6) — catálogo fechado de 14 linhas. Só `dono` edita; os demais papéis
 * veem a tela (o botão some, e a dica abaixo explica o papel certo — o servidor é a proteção real).
 * Nenhum limiar/janela/padrão nasce escrito aqui: tudo vem de `rule.threshold`/`windowHours`/`holdHours`,
 * `null` quando o servidor nunca recebeu um valor.
 */
export function RiskRulesPage() {
  const { admin } = useAuth();
  const isOwner = admin?.role === 'dono';
  const { state, patchOne, retry } = useRiskRules();
  const [editing, setEditing] = useState<RiskRule | null>(null);
  const [conflictNotice, setConflictNotice] = useState(false);

  function handleConflict() {
    setEditing(null);
    setConflictNotice(true);
    retry();
  }

  return (
    <Page
      width="list"
      header={
        <PageHeader
          icon={SlidersHorizontal}
          title="Segurança — Regras"
          description="Limiar, janela e o que cada regra do antifraude faz quando dispara. Nenhum valor nesta tela é sugerido: tudo vem do que já foi gravado pelo dono."
        />
      }
    >
      {!isOwner && (
        <AuthAlert kind="warning" className="mb-4">
          Só o dono edita as regras do antifraude. Você pode ver o estado de cada regra, mas não alterá-lo.
        </AuthAlert>
      )}
      {conflictNotice && (
        <AuthAlert kind="warning" className="mb-4">
          Outra sessão salvou uma destas regras antes. Recarreguei a lista com o que está gravado agora.{' '}
          <button type="button" onClick={() => setConflictNotice(false)} className="font-bold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info">
            Entendi
          </button>
        </AuthAlert>
      )}

      {state.status === 'loading' && <LoadingState label="Carregando regras…" />}
      {state.status === 'error' && <ErrorState message={errorMessage(state.error)} onRetry={retry} />}

      {state.status === 'ready' && (
        <div className="hidden overflow-x-auto rounded-xxl border border-border bg-surface md:block">
          <table className="w-full text-left text-small">
            <caption className="sr-only">Regras do antifraude</caption>
            <thead>
              <tr className="border-b border-border text-caption font-bold uppercase tracking-wider text-text-muted">
                <th scope="col" className="px-4 py-3">Regra</th>
                <th scope="col" className="px-4 py-3">Ação</th>
                <th scope="col" className="px-4 py-3">Situação</th>
                <th scope="col" className="px-4 py-3">Limiar / janela</th>
                <th scope="col" className="px-4 py-3"><span className="sr-only">Ações</span></th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((item) => (
                <Row key={item.code} item={item} isOwner={isOwner} onEdit={() => setEditing(item)} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {state.status === 'ready' && (
        <ul className="space-y-3 md:hidden" aria-label="Regras do antifraude">
          {state.data.map((item) => (
            <Card key={item.code} item={item} isOwner={isOwner} onEdit={() => setEditing(item)} />
          ))}
        </ul>
      )}

      {editing && (
        <EditRiskRuleDialog
          rule={editing}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            setEditing(null);
            patchOne(next);
          }}
          onConflict={handleConflict}
        />
      )}
    </Page>
  );
}

function StatusBadge({ item }: { readonly item: RiskRule }) {
  if (!item.enabled) {
    return <span className="inline-flex items-center rounded-pill bg-elevated px-2.5 py-1 text-caption font-bold text-text-secondary">Desligada</span>;
  }
  if (item.action === 'hold') {
    return <span className="inline-flex items-center rounded-pill bg-danger/10 px-2.5 py-1 text-caption font-bold text-danger">Ligada — contém automaticamente</span>;
  }
  return <span className="inline-flex items-center rounded-pill bg-success/10 px-2.5 py-1 text-caption font-bold text-success">Ligada</span>;
}

function ThresholdSummary({ item }: { readonly item: RiskRule }) {
  if (item.threshold === null || item.windowHours === null) {
    return <span className="text-text-muted">Não configurado</span>;
  }
  return (
    <span className="text-text-secondary">
      {item.threshold} em {item.windowHours}h{item.holdHours !== null ? ` · contém por ${item.holdHours}h` : ''}
    </span>
  );
}

interface RowProps {
  readonly item: RiskRule;
  readonly isOwner: boolean;
  readonly onEdit: () => void;
}

function Actions({ isOwner, onEdit, item }: RowProps) {
  if (!isOwner) return <span className="text-caption text-text-muted">Só o dono edita</span>;
  return (
    <button
      type="button"
      onClick={onEdit}
      aria-label={`Editar ${RISK_RULE_CODE_LABEL[item.code].title}`}
      className="min-h-11 whitespace-nowrap rounded-pill border border-border px-4 text-caption font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info"
    >
      Editar
    </button>
  );
}

const Row = memo(function Row(props: RowProps) {
  const { item } = props;
  const label = RISK_RULE_CODE_LABEL[item.code];
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-4 py-3 align-top">
        <p className="font-semibold text-text">{label.title}</p>
        <p className="text-caption text-text-secondary">{label.detects}</p>
        {item.updatedBy && <p className="mt-1 text-caption text-text-muted">Última alteração {formatDateTime(item.updatedAt)}</p>}
      </td>
      <td className="px-4 py-3 align-top text-text-secondary">{RISK_RULE_ACTION_LABEL[item.action]}</td>
      <td className="px-4 py-3 align-top"><StatusBadge item={item} /></td>
      <td className="px-4 py-3 align-top"><ThresholdSummary item={item} /></td>
      <td className="px-4 py-3 align-top">
        <Actions {...props} />
      </td>
    </tr>
  );
});

const Card = memo(function Card(props: RowProps) {
  const { item } = props;
  const label = RISK_RULE_CODE_LABEL[item.code];
  return (
    <li className="rounded-xxl border border-border bg-surface p-4">
      <p className="font-semibold text-text">{label.title}</p>
      <p className="text-caption text-text-secondary">{label.detects}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <StatusBadge item={item} />
        <span className="text-caption text-text-secondary">{RISK_RULE_ACTION_LABEL[item.action]}</span>
      </div>
      <p className="mt-2 text-caption text-text-secondary">
        <ThresholdSummary item={item} />
      </p>
      <div className="mt-3 border-t border-border pt-3">
        <Actions {...props} />
      </div>
    </li>
  );
});
