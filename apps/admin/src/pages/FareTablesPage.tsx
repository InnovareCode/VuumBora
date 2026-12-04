import { useId, useMemo, useState } from 'react';
import { Banknote } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { Page } from '../components/layout/Page';
import { PageSection } from '../components/layout/PageSection';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestState';
import { AuthAlert } from '../components/auth/AuthAlert';
import { CategoryRatesCard } from '../components/fare/CategoryRatesCard';
import { FareSimulator } from '../components/fare/FareSimulator';
import { FareVersionHistory } from '../components/fare/FareVersionHistory';
import { PublishFareDialog } from '../components/fare/PublishFareDialog';
import { useFareTables } from '../hooks/useFareTables';
import { useAuth } from '../context/AuthContext';
import { LAUNCH_FARE_CATEGORIES, type CategoryFareRates, type FareTableDraft } from '../api';

const CATEGORY_NAMES: Readonly<Record<string, string>> = Object.fromEntries(LAUNCH_FARE_CATEGORIES.map((c) => [c.slug, c.name]));

/** Rascunho inicial: as DUAS categorias do lançamento com os mesmos valores (correção do dono —
 * VuumBora e Conforto saem iguais; ele decide se separa depois, publicando a próxima versão). Números
 * de `docs/decisoes-do-dono.md`, Decisão 7 (04/12/2026) — bandeirada R$ 5,00, R$ 2,00/km, R$ 0,40/min,
 * mínima R$ 8,00. */
function initialCategories(): CategoryFareRates[] {
  return LAUNCH_FARE_CATEGORIES.map((c) => ({ categorySlug: c.slug, baseCents: 500, perKmCents: 200, perMinuteCents: 40, minimumFareCents: 800 }));
}

/**
 * Tarifa (G5) — histórico de versões, formulário por categoria e simulador, e publicação com step-up.
 * Só `dono` (menu e `AppShell` já escondem a rota para os outros; o 403 do servidor é a proteção real).
 *
 * Não existe "salvar rascunho": a versão nasce E publica no mesmo clique (N8 — nunca se edita uma
 * versão depois). O formulário vive só no estado desta tela até a confirmação com reautenticação.
 */
export function FareTablesPage() {
  const { admin } = useAuth();
  const isOwner = admin?.role === 'dono';
  const idPrefix = useId();
  const { items, loading, loadingMore, error, nextCursor, reload, loadMore } = useFareTables();

  const [categories, setCategories] = useState<CategoryFareRates[]>(initialCategories);
  const [note, setNote] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [conflict, setConflict] = useState(false);

  const minimumErrors = useMemo(() => {
    const errors: Record<string, string> = {};
    for (const rates of categories) {
      if (rates.minimumFareCents < 1) errors[rates.categorySlug] = 'Informe a corrida mínima.';
    }
    return errors;
  }, [categories]);
  const canPublish = Object.keys(minimumErrors).length === 0;

  const draft: FareTableDraft = useMemo(() => ({ isTest: false, ...(note.trim() ? { note: note.trim() } : {}), categories }), [categories, note]);

  function updateCategory(next: CategoryFareRates) {
    setCategories((prev) => prev.map((c) => (c.categorySlug === next.categorySlug ? next : c)));
  }

  const empty = !loading && !error && items.length === 0;

  return (
    <Page
      width="form"
      header={
        <PageHeader
          icon={Banknote}
          title="Tarifa"
          description="Bandeirada, por km, por minuto e corrida mínima — por categoria, com histórico e simulador."
        />
      }
    >
      <AuthAlert kind="warning">
        Publicar cria uma versão <strong className="font-bold">imutável</strong> e nunca edita a anterior. Para corrigir um valor, publique
        a versão seguinte — nenhuma cotação já emitida muda de preço. Você pode publicar quantas versões quiser, a qualquer hora.
      </AuthAlert>

      {isOwner ? (
        <>
          <PageSection title="Nova versão">
            <div className="space-y-5 rounded-xxl border border-border bg-surface p-5 sm:p-6">
              <div className="grid gap-4 sm:grid-cols-2">
                {categories.map((rates) => (
                  <CategoryRatesCard
                    key={rates.categorySlug}
                    idPrefix={`${idPrefix}-${rates.categorySlug}`}
                    categoryName={CATEGORY_NAMES[rates.categorySlug] ?? rates.categorySlug}
                    rates={rates}
                    onChange={updateCategory}
                    minimumError={minimumErrors[rates.categorySlug]}
                  />
                ))}
              </div>

              <p className="text-caption text-text-muted">
                Motorista mulher, Pet e Entrega ficam fora: são categorias desligadas hoje e categoria desligada não cota.
              </p>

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
                  placeholder="Ex.: reajuste de dezembro de 2026."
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
                  aria-disabled={!canPublish}
                  onClick={(e) => {
                    if (!canPublish) {
                      e.preventDefault();
                      return;
                    }
                    setPublishing(true);
                  }}
                  className="flex h-12 items-center justify-center rounded-xl bg-cta px-6 text-body font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                >
                  Publicar tarifa
                </button>
              </div>
            </div>
          </PageSection>

          <PageSection title="Simulador">
            <div className="rounded-xxl border border-border bg-surface p-5 sm:p-6">
              <FareSimulator draft={draft} categoryNames={CATEGORY_NAMES} />
            </div>
          </PageSection>
        </>
      ) : (
        <AuthAlert kind="warning">Seu papel só pode ver esta página. Publicar tarifa exige o papel "dono".</AuthAlert>
      )}

      <PageSection title="Histórico de versões">
        {loading && <LoadingState label="Carregando histórico…" />}
        {!loading && error && <ErrorState message={error} onRetry={reload} />}
        {empty && <EmptyState title="Nenhuma versão publicada ainda" hint="A tarifa de teste semeada no banco aparece aqui até a primeira publicação real." />}
        {!loading && !error && items.length > 0 && (
          <>
            <FareVersionHistory versions={items} categoryNames={CATEGORY_NAMES} />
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
        <PublishFareDialog
          draft={draft}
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
