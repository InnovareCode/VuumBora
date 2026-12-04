import { useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Clock, PlugZap } from 'lucide-react';
import type { ApiError, Result } from '../../api';
import { errorMessage } from '../../api';
import { useCountdown } from '../../hooks/useCountdown';

export const SETTINGS_TEST_LIMIT_PER_HOUR = 10;

type Outcome = { readonly kind: 'idle' } | { readonly kind: 'ok' } | { readonly kind: 'failed'; readonly error: ApiError };

/**
 * Botão "Testar conexão" + resultado, para Mapa, Armazenamento (F3) e Pagamento (F3b). O que o teste
 * PROVA e o que NÃO prova fica escrito de forma PERMANENTE (não só depois do clique): um "verde" aqui
 * nunca pode sugerir mais do que realmente foi checado — ver `testGeoConnection`/
 * `testDocumentStorageConnection`/`testProviderConnection`. Genérico em `T`: o corpo de sucesso nunca é
 * lido aqui (cada chamador tem seu próprio formato — `{reachable:true}`, `{environment,accountLabel}`…),
 * só o `ok`/`error` importa para este componente.
 */
export function ConnectionTestPanel<T>({
  title,
  proves,
  doesNotProve,
  dirty,
  configured,
  notConfiguredHint,
  run,
}: {
  readonly title: string;
  /** O que uma resposta "ok" comprova de fato. */
  readonly proves: ReactNode;
  /** O que o teste NÃO comprova, mesmo dando certo — fica ao lado, com o mesmo peso visual. */
  readonly doesNotProve: ReactNode;
  /** Há alteração salva pendente de recarregar — o teste usa o que está SALVO, então testar agora mediria o valor antigo. */
  readonly dirty: boolean;
  readonly configured: boolean;
  readonly notConfiguredHint: string;
  readonly run: () => Promise<Result<T>>;
}) {
  const [testing, setTesting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const [limitedUntil, setLimitedUntil] = useState<number | null>(null);
  const remaining = useCountdown(limitedUntil);
  const limited = remaining > 0;

  const blockedReason = dirty ? 'Salve a alteração pendente antes de testar: o teste usa a configuração salva.' : !configured ? notConfiguredHint : null;
  const blocked = testing || limited || blockedReason !== null;

  async function handleClick() {
    if (blocked) return;
    setTesting(true);
    setOutcome({ kind: 'idle' });
    const result = await run();
    setTesting(false);
    if (result.ok) {
      setOutcome({ kind: 'ok' });
      return;
    }
    if (result.error.kind === 'rate_limited' && result.error.retryAfterSeconds != null) {
      setLimitedUntil(Date.now() + result.error.retryAfterSeconds * 1000);
    }
    setOutcome({ kind: 'failed', error: result.error });
  }

  return (
    <div className="space-y-3 border-t border-border pt-5">
      <div>
        <h3 className="text-small font-bold text-text">{title}</h3>
        <dl className="mt-1.5 grid gap-x-6 gap-y-1 text-caption text-text-secondary sm:grid-cols-2">
          <div>
            <dt className="font-bold text-success">O que isto prova</dt>
            <dd>{proves}</dd>
          </div>
          <div>
            <dt className="font-bold text-warning">O que isto NÃO prova</dt>
            <dd>{doesNotProve}</dd>
          </div>
        </dl>
      </div>

      {blockedReason && <p className="text-small font-medium text-warning">{blockedReason}</p>}
      {limited && (
        <p role="status" className="text-small font-medium text-warning">
          Limite de {SETTINGS_TEST_LIMIT_PER_HOUR} testes por hora atingido. Tente de novo em cerca de {Math.ceil(remaining / 60)} minuto(s).
        </p>
      )}

      <button
        type="button"
        aria-disabled={blocked}
        onClick={(e) => {
          if (blocked) e.preventDefault();
          else void handleClick();
        }}
        className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border-control bg-surface px-5 text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-surface"
      >
        {testing ? (
          <>
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-text/30 border-t-text" aria-hidden="true" />
            Testando…
          </>
        ) : (
          <>
            <PlugZap className="h-4 w-4" aria-hidden="true" />
            Testar conexão
          </>
        )}
      </button>

      <div aria-live="polite" className="empty:hidden">
        {outcome.kind === 'ok' && (
          <div className="flex items-start gap-2.5 rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-small text-text">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <p className="min-w-0 flex-1 font-medium">Conexão aceita agora mesmo — só isso, ver "o que isto prova" acima.</p>
          </div>
        )}
        {outcome.kind === 'failed' && <FailureAlert error={outcome.error} />}
      </div>
    </div>
  );
}

function FailureAlert({ error }: { readonly error: ApiError }) {
  // O limite já aparece, persistente, acima do botão (com o tempo restante) — não repete aqui.
  if (error.kind === 'rate_limited' && error.retryAfterSeconds != null) return null;
  const tone = error.kind === 'network' || error.kind === 'unavailable' || (error.kind === 'settings_test_failed' && !error.credential) ? 'warning' : 'error';
  const Icon = tone === 'warning' ? Clock : AlertCircle;
  return (
    <div
      role="alert"
      className={
        tone === 'warning'
          ? 'flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-small text-text'
          : 'flex items-start gap-2.5 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-small text-text'
      }
    >
      <Icon className={tone === 'warning' ? 'mt-0.5 h-4 w-4 shrink-0 text-warning' : 'mt-0.5 h-4 w-4 shrink-0 text-danger'} aria-hidden="true" />
      <p className="min-w-0 flex-1 font-medium">{errorMessage(error)}</p>
    </div>
  );
}
