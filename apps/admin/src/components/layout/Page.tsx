import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/cn';

export type PageWidth = 'focus' | 'form' | 'detail' | 'list';

interface PageBack {
  readonly to: string;
  readonly label: string;
}

interface PageProps {
  /** Obrigatório, sem padrão: cada tela declara o tipo (docs/padrao-layout-admin.md §2). */
  readonly width: PageWidth;
  /** Link de volta acima do cabeçalho (telas de detalhe). */
  readonly back?: PageBack;
  /** Normalmente um <PageHeader/>. */
  readonly header?: ReactNode;
  /** Busca, filtros, abas — fica mais perto do conteúdo que filtra do que de uma seção comum. */
  readonly toolbar?: ReactNode;
  /** As seções da tela. */
  readonly children: ReactNode;
}

const MAX_WIDTH: Record<PageWidth, string> = {
  focus: 'max-w-focus',
  form: 'max-w-form',
  detail: 'max-w-detail',
  list: 'max-w-list',
};

/**
 * Container de toda tela dentro da casca (docs/padrao-layout-admin.md §5.1).
 * Único dono da largura máxima e do ritmo vertical entre back/header/toolbar/
 * conteúdo — nenhuma página aplica `mx-auto`/`max-w-*`/`mb-*` por conta própria
 * depois disto. `focus` é a única largura centralizada (tela de status, sem
 * vizinho com quem alinhar); as demais ficam à esquerda, mesma borda da barra
 * superior e do `PageHeader` em toda troca de tela.
 */
export function Page({ width, back, header, toolbar, children }: PageProps) {
  return (
    <div className={cn('w-full', MAX_WIDTH[width], width === 'focus' ? 'mx-auto py-9' : null)}>
      {back && (
        <div className="mb-2">
          <Link
            to={back.to}
            className="inline-flex min-h-11 items-center gap-1 rounded-sm text-small text-text-secondary outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-info"
          >
            ← {back.label}
          </Link>
        </div>
      )}
      {header && <div className="mb-(--admin-gap-header)">{header}</div>}
      {toolbar && <div className="mb-(--admin-gap-toolbar)">{toolbar}</div>}
      <div className="flex flex-col gap-(--admin-gap-section)">{children}</div>
    </div>
  );
}
