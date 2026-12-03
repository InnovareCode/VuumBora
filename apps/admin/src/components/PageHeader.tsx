import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../lib/cn';

/**
 * Cabeçalho padrão de tela do admin.
 *
 * Anatomia: selo com o ícone da área, empilhado ACIMA do título (não ao lado)
 * · título · uma linha dizendo para que serve a tela. O ícone deve ser o
 * MESMO que a área tem no menu (`nav/adminNav.ts`) — o cabeçalho serve para
 * confirmar onde a pessoa está, e um ícone diferente do menu faria exatamente
 * o contrário disso.
 *
 * O selo fica na mesma borda esquerda do título (e do conteúdo abaixo, via
 * `Page`) em TODOS os tamanhos — inclusive mobile, onde antes ele desaparecia
 * (`hidden … sm:flex`). O vão selo → título é `--admin-gap-heading`, o mesmo
 * papel que o `PageSection` usa entre o `h2` e o corpo (docs/padrao-layout-admin.md §3).
 */
export function PageHeader({
  title,
  description,
  icon: Icon,
  badge,
  actions,
  className,
}: {
  readonly title: string;
  /** Uma frase sobre para que serve a tela. */
  readonly description?: ReactNode;
  /** Ícone da área — o mesmo do menu. */
  readonly icon?: LucideIcon;
  /** Ao lado do título (ex. `StatusPill`) — para detalhes que hoje montam cabeçalho próprio só por isto. */
  readonly badge?: ReactNode;
  /** Ação principal da tela. */
  readonly actions?: ReactNode;
  /** Só para a exceção registrada no padrão — nunca para margem (docs/padrao-layout-admin.md §3). */
  readonly className?: string;
}) {
  return (
    <header className={cn('flex flex-col', className)}>
      {Icon && (
        <span
          className="mb-(--admin-gap-heading) flex h-11 w-11 shrink-0 items-center justify-center rounded-xxl bg-cta/10 text-cta-pressed"
          aria-hidden="true"
        >
          <Icon className="h-5 w-5" />
        </span>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-title font-bold tracking-tight text-text sm:text-heading">{title}</h1>
            {badge}
          </div>
          {description && <p className="mt-1 text-small font-medium text-text-secondary">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
