import { ListChecks } from 'lucide-react';
import type { BackupMissingKey } from '../../api';

const STEP_ORDER: readonly BackupMissingKey[] = ['service', 'google_credentials', 'google_connection', 'key'];

const STEP_TEXT: Record<BackupMissingKey, { readonly text: string; readonly href?: string }> = {
  service: { text: 'Espere o serviço de backup voltar a dar sinal. Nenhum passo abaixo funciona enquanto ele estiver fora do ar.' },
  google_credentials: { text: 'Salve o ID e a chave secreta do Google', href: '#backup-google-title' },
  google_connection: { text: 'Conecte a conta Google', href: '#backup-google-title' },
  key: { text: 'Gere e guarde a chave do backup', href: '#backup-key-title' },
};

/**
 * Passo a passo do que falta para o automático ligar e para "Fazer backup agora" valer como backup de
 * verdade (contrato: `missing`). Some sozinho quando a lista esvazia — não é um aviso permanente.
 */
export function BackupMissingSteps({ missing }: { readonly missing: readonly BackupMissingKey[] }) {
  if (missing.length === 0) return null;
  const steps = STEP_ORDER.filter((key) => missing.includes(key));

  return (
    <section aria-labelledby="backup-missing-title" className="space-y-3 rounded-xxl border border-warning/30 bg-warning/10 px-4 py-4 sm:px-5">
      <div className="flex items-center gap-2">
        <ListChecks className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <h2 id="backup-missing-title" className="text-small font-bold text-text">
          O que falta para ligar o backup
        </h2>
      </div>
      <ol className="list-decimal pl-5 text-small text-text-secondary">
        {steps.map((key) => {
          const step = STEP_TEXT[key];
          return (
            <li key={key}>
              {step.href ? (
                <a href={step.href} className="inline-flex min-h-11 items-center font-medium text-text underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-info">
                  {step.text}
                </a>
              ) : (
                <span className="font-medium text-text">{step.text}</span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
