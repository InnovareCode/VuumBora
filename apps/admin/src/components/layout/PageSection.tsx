import { useId, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

interface PageSectionProps {
  /** Vira <h2> text-subtitle bold; com title a seção ganha aria-labelledby. */
  readonly title?: string;
  /** À direita do título — só tem efeito quando `title` também é passado. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/**
 * Seção com título opcional (docs/padrao-layout-admin.md §5.2). Substitui os
 * `<h2>` com `mb-3` soltos espalhados pelas telas — aqui o vão título → corpo
 * é sempre `--admin-gap-heading`.
 */
export function PageSection({ title, actions, children }: PageSectionProps) {
  const headingId = useId();
  return (
    <section {...(title ? { 'aria-labelledby': headingId } : {})}>
      {title && (
        <div className={cn('flex flex-wrap items-center justify-between gap-3', 'mb-(--admin-gap-heading)')}>
          <h2 id={headingId} className="text-subtitle font-bold text-text">
            {title}
          </h2>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
