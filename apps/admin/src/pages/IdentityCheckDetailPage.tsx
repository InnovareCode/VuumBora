import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Ban, CheckCircle2, HelpCircle } from 'lucide-react';
import { useIdentityCheckDetail } from '../hooks/useIdentityCheckDetail';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { IdentityCheckReasonBadge } from '../components/identity/IdentityCheckReasonBadge';
import { IdentityPhotoCompare } from '../components/identity/IdentityPhotoCompare';
import { IdentityDecisionDialog } from '../components/identity/IdentityDecisionDialog';
import type { IdentityCheckDecisionResult, IdentityDecision } from '../api';

const CONFLICT_NOTICE = 'Esta conferência já foi decidida (por você ou por outra pessoa) enquanto a confirmação estava aberta.';

const DECISION_TEXT: Readonly<Record<IdentityDecision, (driverName: string) => string>> = {
  match: (driverName) => `Confirmado: é ${driverName}. Ele continua online normalmente.`,
  unclear: (driverName) => `${driverName} vai precisar enviar outra selfie para continuar online.`,
  different_person: (driverName) => `A conta de ${driverName} foi suspensa.`,
};

/**
 * Detalhe de UMA conferência de selfie (`docs/contrato-foto-motorista.md`, "Painel"): a foto aprovada e
 * a selfie lado a lado, e as três decisões possíveis. Nenhuma decisão é otimista — a tela só muda
 * depois que o servidor confirma.
 */
export function IdentityCheckDetailPage() {
  const { checkId = '' } = useParams<{ checkId: string }>();
  const { item, loading, error, errorKind, reload } = useIdentityCheckDetail(checkId);
  const [open, setOpen] = useState<IdentityDecision | null>(null);
  const [decided, setDecided] = useState<IdentityCheckDecisionResult | null>(null);
  const [conflict, setConflict] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [comparable, setComparable] = useState(false);
  const forbiddenRef = useRef<HTMLDivElement>(null);
  const forbidden = revoked || errorKind === 'forbidden';

  useEffect(() => {
    if (!forbidden) return;
    setOpen(null);
    forbiddenRef.current?.focus();
  }, [forbidden]);

  return (
    <Page
      width="detail"
      back={{ to: '/identity-checks', label: 'Voltar para a fila' }}
      header={
        <PageHeader
          title={item && !forbidden ? item.driverName : 'Conferir selfie'}
          badge={item && !forbidden && <IdentityCheckReasonBadge reason={item.reason} />}
        />
      }
    >
      {loading ? <LoadingState label="Carregando conferência…" /> : null}
      {!loading && (error || forbidden) ? (
        <div ref={forbiddenRef} tabIndex={-1} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-info">
          <ErrorState message={forbidden ? 'Seu usuário não tem permissão para ver isto.' : (error ?? '')} {...(!forbidden && errorKind !== 'not_found' ? { onRetry: () => void reload() } : {})} />
        </div>
      ) : null}
      {!loading && !error && !forbidden && !item && !decided && !conflict ? (
        <EmptyState title="Conferência não encontrada" hint="Ela já deve ter sido decidida por alguém, ou o link está errado." />
      ) : null}

      {!loading && !error && !forbidden && (item || decided || conflict) ? (
        <div className="flex flex-col gap-(--admin-gap-section)">
          {decided ? (
            <div role="status" className="rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-small text-text">
              {DECISION_TEXT[decided.decision](item?.driverName ?? 'o motorista')}
            </div>
          ) : null}

          {conflict ? (
            <div role="status" className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-small text-text">
              {CONFLICT_NOTICE}
            </div>
          ) : null}

          {item && !decided ? (
            <>
              <IdentityPhotoCompare checkId={item.checkId} driverName={item.driverName} onForbidden={() => setRevoked(true)} onComparable={setComparable} />

              <div className="flex flex-wrap gap-3 border-t border-border pt-4">
                <button
                  type="button"
                  disabled={!comparable}
                  onClick={() => setOpen('match')}
                  className="disabled:cursor-not-allowed disabled:opacity-50 flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 py-2.5 text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  É a mesma pessoa
                </button>
                <button
                  type="button"
                  onClick={() => setOpen('unclear')}
                  className="flex min-h-11 items-center gap-2 rounded-pill border border-border-control px-5 py-2.5 text-small font-bold text-text outline-none transition-colors hover:border-cta-pressed/60 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
                >
                  <HelpCircle className="h-4 w-4" aria-hidden="true" />
                  Não dá para ver bem
                </button>
                <button
                  type="button"
                  disabled={!comparable}
                  onClick={() => setOpen('different_person')}
                  className="disabled:cursor-not-allowed disabled:opacity-50 flex min-h-11 items-center gap-2 rounded-pill border border-danger/40 px-5 py-2.5 text-small font-bold text-danger outline-none transition-colors hover:bg-danger-fill hover:text-white focus-visible:ring-2 focus-visible:ring-info"
                >
                  <Ban className="h-4 w-4" aria-hidden="true" />
                  É outra pessoa
                </button>
              </div>
              {!comparable ? (
                <p className="text-small text-text-secondary">
                  Só dá para dizer se é a mesma pessoa vendo as duas imagens. Se elas não abrirem, use “Não dá para ver bem”: o motorista envia outra selfie.
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {open && item ? (
        <IdentityDecisionDialog
          checkId={item.checkId}
          driverName={item.driverName}
          decision={open}
          onDecided={(result) => {
            setDecided(result);
            setOpen(null);
          }}
          onConflict={() => {
            setConflict(true);
            setOpen(null);
            void reload();
          }}
          onForbidden={() => setRevoked(true)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Page>
  );
}
