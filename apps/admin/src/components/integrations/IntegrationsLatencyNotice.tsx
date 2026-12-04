import { Info } from 'lucide-react';

/**
 * Aviso permanente sobre o atraso de propagação — limite DECLARADO pela Vega, não bug. O cache de
 * configuração do servidor pode levar até 15 s para refletir uma troca; o worker de despacho, que já
 * está rodando com o token/credencial ANTIGOS em memória, só pega o novo valor ao reiniciar.
 */
export function IntegrationsLatencyNotice() {
  return (
    <aside aria-labelledby="integrations-latency-title" className="flex items-start gap-3 rounded-xxl border border-info/30 bg-info/10 px-4 py-4 sm:px-5">
      <Info className="mt-0.5 h-5 w-5 shrink-0 text-info" aria-hidden="true" />
      <div className="min-w-0 space-y-1.5 text-small leading-relaxed text-text-secondary">
        <h2 id="integrations-latency-title" className="text-small font-bold text-text">
          A alteração não vale na hora
        </h2>
        <p>
          Depois de salvar, a nova configuração pode levar até <strong className="font-bold text-text">15 segundos</strong> para valer em todo o
          sistema.
        </p>
        <p>
          O processo de despacho (que busca motorista para cada corrida) carrega o token do Mapbox e a credencial do
          armazenamento só na inicialização: ele continua usando o valor <strong className="font-bold text-text">antigo</strong> até ser reiniciado,
          mesmo depois de salvar aqui.
        </p>
      </div>
    </aside>
  );
}
