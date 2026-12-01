/**
 * Sinalizadores que só podem existir LIGADOS em homologação (N8 e N17 do
 * `docs/plano-m5.md`): tarifa de TESTE cotando (`ALLOW_TEST_FARES`) e corrida
 * sem cobrança (`ALLOW_UNBILLED_TRIPS`). Ponto ÚNICO de leitura dos dois —
 * nenhum outro módulo deve ler `process.env.ALLOW_TEST_FARES` ou
 * `process.env.ALLOW_UNBILLED_TRIPS` diretamente, para não haver dois lugares
 * de decisão que possam divergir.
 *
 * Trava de VERDADE, não só aviso (achado Vulcano, fatia H0, 01/12/2026):
 * antes desta trava, `allowTestFares` em `geo-config.ts` lia a variável de
 * ambiente direto — `app.ts` só *logava um aviso* quando `NODE_ENV=production`
 * e a flag vinha `true`, mas o valor efetivo continuava `true`. Um
 * `ALLOW_TEST_FARES=true` colado por engano no serviço de produção (ex.:
 * reaproveitar o `.env` de homologação) deixava a tarifa de teste cotar de
 * verdade para passageiro real — o log era a ÚNICA defesa. Aqui as duas
 * flags voltam para `false` SEMPRE que `NODE_ENV` é `production` — e esse
 * também é o padrão de `env.ts` quando a variável está ausente (falha
 * fechada: ambiente mal configurado = produção, nunca o contrário).
 */

export interface HomologationFlags {
  readonly allowTestFares: boolean;
  readonly allowUnbilledTrips: boolean;
}

export interface HomologationFlagsResult {
  readonly flags: HomologationFlags;
  /** Nomes de variável que pediam `true` mas foram neutralizadas por estar em produção — nunca fica em silêncio. */
  readonly forcedOffInProduction: readonly string[];
}

type Source = Readonly<Record<string, string | undefined>>;

const isTrue = (source: Source, name: string): boolean => (source[name] ?? '').trim() === 'true';

export function loadHomologationFlags(source: Source = process.env): HomologationFlagsResult {
  // Mesmo padrão de `env.ts`: ausente = 'production' (padrão seguro).
  const isProduction = (source['NODE_ENV'] ?? 'production').trim() === 'production';

  const forcedOffInProduction: string[] = [];
  const resolve = (name: string): boolean => {
    const raw = isTrue(source, name);
    if (raw && isProduction) {
      forcedOffInProduction.push(name);
      return false;
    }
    return raw;
  };

  // Ordem fixa (não depende de iteração de objeto) para a lista de avisos ser estável em teste e em log.
  const allowTestFares = resolve('ALLOW_TEST_FARES');
  const allowUnbilledTrips = resolve('ALLOW_UNBILLED_TRIPS');

  return {
    flags: { allowTestFares, allowUnbilledTrips },
    forcedOffInProduction,
  };
}
