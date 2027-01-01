import { useEffect, useRef, useState } from 'react';
import { ImageOff, RefreshCw, UserRound } from 'lucide-react';
import { useApi } from '../../context/ApiContext';
import { errorMessage } from '../../api';
import { formatTime } from '../../lib/documentFormat';
import { LoadingState } from '../RequestState';

/** Teto do contrato para a URL de visualização (≤ 300 s), mesmo valor do documento. */
const MAX_VIEW_URL_TTL_MS = 300_000;

type CompareState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'error'; readonly message: string }
  | { readonly phase: 'expired' }
  | {
      readonly phase: 'open';
      readonly selfieUrl: string;
      readonly photoUrl: string | null;
      readonly expiresAtMs: number;
      readonly brokenSelfie: boolean;
      readonly brokenPhoto: boolean;
    };

/**
 * Lado a lado a foto aprovada e a selfie de conferência — "grandes e do mesmo tamanho, empilhadas no
 * celular" (contrato). Busca as URLs ao MONTAR: abrir esta conferência já É o clique deliberado que
 * audita a visualização (N5) — diferente do documento, onde vários arquivos dividem uma tela e cada um
 * precisa do próprio clique.
 *
 * A URL mora só no estado deste componente — nunca em log, `title` nem na barra de endereço (só
 * `<img src>`, sem `<a href>`). Vence em até 300 s; passado isso, sai do estado e pede outra visualização.
 */
export function IdentityPhotoCompare({
  checkId,
  driverName,
  onForbidden,
  onComparable,
}: {
  readonly checkId: string;
  readonly driverName: string;
  readonly onForbidden: () => void;
  /** As duas imagens estão na tela? Sem isso ninguém decide se é a mesma pessoa. */
  readonly onComparable: (comparable: boolean) => void;
}) {
  const api = useApi();
  const [state, setState] = useState<CompareState>({ phase: 'loading' });
  // Resposta que chega depois de desmontar (ou de outra tentativa) não vira estado.
  const requestId = useRef(0);

  async function load() {
    const id = ++requestId.current;
    setState({ phase: 'loading' });
    const result = await api.identityCheck.view(checkId);
    if (id !== requestId.current) return;
    if (!result.ok) {
      if (result.error.kind === 'forbidden') {
        onForbidden();
        return;
      }
      setState({ phase: 'error', message: errorMessage(result.error) });
      return;
    }
    const expiresAtMs = Math.min(Date.parse(result.data.expiresAt), Date.now() + MAX_VIEW_URL_TTL_MS);
    setState({ phase: 'open', selfieUrl: result.data.selfieUrl, photoUrl: result.data.photoUrl, expiresAtMs, brokenSelfie: false, brokenPhoto: false });
  }

  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só recarrega ao trocar de conferência, não a cada render de `api`/`onForbidden`.
  }, [checkId]);

  // O vencimento não muda a resposta: quem conferia já viu as duas imagens.
  const comparable = state.phase === 'open' ? state.photoUrl !== null && !state.brokenPhoto && !state.brokenSelfie : state.phase === 'expired' ? null : false;
  useEffect(() => {
    if (comparable !== null) onComparable(comparable);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avisa só quando a resposta muda, não a cada render do pai.
  }, [comparable]);

  // Vencimento: a URL sai do estado no instante em que deixa de valer.
  const expiresAtMs = state.phase === 'open' ? state.expiresAtMs : null;
  useEffect(() => {
    if (expiresAtMs === null) return undefined;
    const timer = setTimeout(() => {
      requestId.current += 1;
      setState({ phase: 'expired' });
    }, Math.max(0, expiresAtMs - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAtMs]);

  if (state.phase === 'loading') return <LoadingState label="Carregando as fotos…" />;

  if (state.phase === 'error') {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 rounded-xl border border-danger/30 bg-danger-fill px-3 py-2.5 text-small text-text">
        <span>Não foi possível carregar as imagens. {state.message}</span>
        <button
          type="button"
          onClick={() => void load()}
          className="flex min-h-11 items-center gap-2 rounded-pill border border-white/40 px-4 py-2 text-small font-bold text-text outline-none focus-visible:ring-2 focus-visible:ring-info"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Tentar de novo
        </button>
      </div>
    );
  }

  if (state.phase === 'expired') {
    return (
      <div className="flex flex-col items-start gap-2 rounded-xl border border-border bg-elevated px-3 py-2.5 text-small text-text-secondary">
        <span>O link das imagens venceu (vale 5 minutos) e saiu da tela.</span>
        <button
          type="button"
          onClick={() => void load()}
          className="flex min-h-11 items-center gap-2 rounded-pill border border-border-control px-4 py-2 text-small font-bold text-text outline-none transition-colors hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Recarregar as imagens
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-caption font-semibold text-text-secondary">
        Link válido até {formatTime(new Date(state.expiresAtMs).toISOString())} (5 minutos). Cada visualização fica registrada.
      </p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <PhotoFrame
          label="Foto aprovada"
          url={state.photoUrl}
          broken={state.brokenPhoto}
          alt={`Foto de perfil aprovada de ${driverName}`}
          onBroken={() => setState((prev) => (prev.phase === 'open' ? { ...prev, brokenPhoto: true } : prev))}
          emptyHint="Este motorista está sem foto de perfil aprovada."
        />
        <PhotoFrame
          label="Selfie enviada"
          url={state.selfieUrl}
          broken={state.brokenSelfie}
          alt={`Selfie de conferência enviada por ${driverName}`}
          onBroken={() => setState((prev) => (prev.phase === 'open' ? { ...prev, brokenSelfie: true } : prev))}
        />
      </div>
    </div>
  );
}

function PhotoFrame({
  label,
  url,
  broken,
  alt,
  onBroken,
  emptyHint,
}: {
  readonly label: string;
  readonly url: string | null;
  readonly broken: boolean;
  readonly alt: string;
  readonly onBroken: () => void;
  readonly emptyHint?: string;
}) {
  return (
    <figure className="flex flex-col gap-2">
      <p className="text-caption font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      {url && !broken ? (
        <img
          src={url}
          alt={alt}
          referrerPolicy="no-referrer"
          decoding="async"
          onError={onBroken}
          className="aspect-square w-full rounded-xxl border border-border object-cover"
        />
      ) : (
        <div
          role={url ? 'alert' : undefined}
          className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-xxl border border-dashed border-border-control bg-elevated px-3 text-center text-small text-text-secondary"
        >
          {url ? <ImageOff className="h-6 w-6" aria-hidden="true" /> : <UserRound className="h-6 w-6" aria-hidden="true" />}
          <span>{url ? 'Não foi possível exibir esta imagem.' : (emptyHint ?? 'Sem imagem.')}</span>
        </div>
      )}
    </figure>
  );
}
