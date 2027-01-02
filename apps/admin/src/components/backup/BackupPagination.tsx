import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Paginação por número de página (o contrato devolve `page`/`pageSize`/`total`, não cursor) — execuções e cópias no Drive. */
export function BackupPagination({
  page,
  pageSize,
  total,
  onChange,
  label,
}: {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly onChange: (page: number) => void;
  /** Texto para leitor de tela, ex. "Paginação do histórico de backups". */
  readonly label: string;
}) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  if (lastPage <= 1) return null;

  return (
    <nav aria-label={label} className="mt-4 flex items-center justify-between gap-3">
      <button
        type="button"
        onClick={() => onChange(page - 1)}
        disabled={page <= 1}
        className="flex min-h-11 items-center gap-1.5 rounded-pill border border-border px-4 py-2 text-small font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border disabled:hover:text-text-secondary"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        Anterior
      </button>
      <p role="status" className="text-small font-medium text-text-secondary">
        Página {page} de {lastPage} · {total} {total === 1 ? 'registro' : 'registros'}
      </p>
      <button
        type="button"
        onClick={() => onChange(page + 1)}
        disabled={page >= lastPage}
        className="flex min-h-11 items-center gap-1.5 rounded-pill border border-border px-4 py-2 text-small font-bold text-text-secondary outline-none transition-colors hover:border-cta-pressed/40 hover:text-cta-pressed focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border disabled:hover:text-text-secondary"
      >
        Próxima
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </nav>
  );
}
