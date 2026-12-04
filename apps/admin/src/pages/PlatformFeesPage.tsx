import { useId, useMemo, useState } from 'react';
import { Percent } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { PageSection } from '../components/layout/PageSection';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { AuthAlert } from '../components/auth/AuthAlert';
import { FeeRatesCard } from '../components/platformFee/FeeRatesCard';
import { PlatformFeeVersionHistory } from '../components/platformFee/PlatformFeeVersionHistory';
import { PublishPlatformFeeDialog } from '../components/platformFee/PublishPlatformFeeDialog';
import { usePlatformFeeTables } from '../hooks/usePlatformFeeTables';
import { useAuth } from '../context/AuthContext';
import { LAUNCH_FARE_CATEGORIES, type PlatformFeeRates } from '../api';

const CATEGORY_NAMES: Readonly<Record<string, string>> = Object.fromEntries(LAUNCH_FARE_CATEGORIES.map((c) => [c.slug, c.name]));

/** Rascunho inicial VAZIO (zero em cada campo): diferente da tarifa, os cortes da faixa 20-25% e a
 * taxa de cancelamento ainda não foram decididos pelo dono (`docs/decisoes-do-dono.md`) — não há
 * número de negócio para pré-preencher. */
function initialRates(): PlatformFeeRates[] {
  return LAUNCH_FARE_CATEGORIES.map((c) => ({ categorySlug: c.slug, commissionBp: 0, cancellationFeeCents: 0 }));
}

/**
 * Comissão (F4) — histórico de versões, formulário por categoria e publicação com step-up. Mesmo
 * padrão da Tarifa (G5): só `dono`, sem "salvar rascunho" (a versão nasce E publica no mesmo clique),
 * e nenhuma versão publicada é editada depois.
 */
export function PlatformFeesPage() {
  const { admin } = useAuth();
  const isOwner = admin?.role === 'dono';
  const idPrefix = useId();
  const { items, loading, loadingMore, error, nextCursor, reload, loadMore } = usePlatformFeeTables();

  const [rates, setRates] = useState<PlatformFeeRates[]>(initialRates);
  const [note, setNote] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [conflict, setConflict] = useState(false);

  const zeroCommission = useMemo(() => rates.filter((r) => r.commissionBp === 0).map((r) => CATEGORY_NAMES[r.categorySlug] ?? r.categorySlug), [rates]);

  function updateRates(next: PlatformFeeRates) {
    setRates((prev) => prev.map((r) => (r.categorySlug === next.categorySlug ? next : r)));
  }

  const empty = !loading && !error && items.length === 0;
  const trimmedNote = note.trim();

  return (
    <Page
      width="form"
      header={
        <PageHeader
          icon={Percent}
          title="Comissão"
          description="Percentual retido pela plataforma e taxa de cancelamento — por categoria, com histórico."
        />
      }
    >
      <AuthAlert kind="warning">
        Publicar cria uma versão <strong className="font-bold">imutável</strong> e nunca edita a anterior. Para corrigir um valor, publique
        a versão seguinte — nenhuma cotação já emitida muda de preço. Você pode publicar quantas versões quiser, a qualquer hora.
      </AuthAlert>

      {isOwner ? (
        <PageSection title="Nova versão">
          <div className="space-y-5 rounded-xxl border border-border bg-surface p-5 sm:p-6">
            <AuthAlert kind="warning">
              A regra de cancelamento (quando cobrar, quem paga e quanto vai ao motorista) ainda{' '}
              <strong className="font-bold">não foi definida</strong> pelo dono — é a decisão 15. O valor abaixo fica pronto
              para quando ela chegar; publicar agora não aciona nenhuma cobrança por conta própria.
            </AuthAlert>

            <div className="grid gap-4 sm:grid-cols-2">
              {rates.map((r) => (
                <FeeRatesCard
                  key={r.categorySlug}
                  idPrefix={`${idPrefix}-${r.categorySlug}`}
                  categoryName={CATEGORY_NAMES[r.categorySlug] ?? r.categorySlug}
                  rates={r}
                  onChange={updateRates}
                />
              ))}
            </div>

            <p className="text-caption text-text-muted">
              Motorista mulher, Pet e Entrega ficam fora: são categorias desligadas hoje e categoria desligada não cota.
            </p>

            {zeroCommission.length > 0 && (
              <AuthAlert kind="warning">
                Comissão zerada em {zeroCommission.join(', ')}: confirme se é intencional antes de publicar.
              </AuthAlert>
            )}

            <div className="min-w-0 space-y-1.5">
              <label htmlFor={`${idPrefix}-note`} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                Nota desta versão (opcional)
              </label>
              <textarea
                id={`${idPrefix}-note`}
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 500))}
                rows={2}
                aria-describedby={`${idPrefix}-note-hint`}
                className="w-full rounded-xl border border-border bg-input px-4 py-3 text-body text-text outline-none transition-colors placeholder:text-text-muted focus:border-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
                placeholder="Ex.: ajuste de comissão de dezembro de 2026."
              />
              <p id={`${idPrefix}-note-hint`} className="text-caption text-text-muted">
                Até 500 caracteres — fica guardada com a versão, só para consulta interna.
              </p>
            </div>

            {conflict && (
              <AuthAlert kind="warning">
                Algo deu errado ao confirmar a publicação. Confira o histórico abaixo antes de tentar de novo.{' '}
                <button type="button" onClick={() => setConflict(false)} className="font-bold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info">
                  Entendi
                </button>
              </AuthAlert>
            )}

            <div className="flex justify-end border-t border-border pt-5">
              <button
                type="button"
                onClick={() => setPublishing(true)}
                className="flex h-12 items-center justify-center rounded-xl bg-cta px-6 text-body font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
              >
                Publicar comissão
              </button>
            </div>
          </div>
        </PageSection>
      ) : (
        <AuthAlert kind="warning">Seu papel só pode ver esta página. Publicar comissão exige o papel "dono".</AuthAlert>
      )}

      <PageSection title="Histórico de versões">
        {loading && <LoadingState label="Carregando histórico…" />}
        {!loading && error && <ErrorState message={error} onRetry={reload} />}
        {empty && <EmptyState title="Nenhuma versão publicada ainda" hint="A faixa de comissão e a taxa de cancelamento ainda não foram decididas pelo dono." />}
        {!loading && !error && items.length > 0 && (
          <>
            <PlatformFeeVersionHistory versions={items} categoryNames={CATEGORY_NAMES} />
            {nextCursor && (
              <div className="mt-4 flex justify-center">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="min-h-11 rounded-pill border border-border px-5 py-2.5 text-small font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loadingMore ? 'Carregando…' : 'Carregar mais'}
                </button>
              </div>
            )}
          </>
        )}
      </PageSection>

      {publishing && (
        <PublishPlatformFeeDialog
          note={trimmedNote || undefined}
          rates={rates}
          onClose={() => setPublishing(false)}
          onConflict={() => {
            setPublishing(false);
            setConflict(true);
          }}
          onPublished={() => {
            setPublishing(false);
            void reload();
          }}
        />
      )}
    </Page>
  );
}
