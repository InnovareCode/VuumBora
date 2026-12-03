/**
 * Comparação pura (sem I/O) do portão de cobertura de integração — separada de
 * `scripts/route-coverage-gate.ts` só para ser testável com rotas sintéticas, sem montar o app real
 * nem rodar a suíte inteira (`test/route-coverage-gate.test.ts`, mesmo espírito do "controle
 * negativo" que `consent-gate-coverage.test.ts` já faz para `findViolations`).
 */
export interface RouteCoverageReport {
  /** Rotas SEM acerto e FORA da linha de base — dívida NOVA. Qualquer uma aqui faz o portão falhar. */
  readonly newDebt: readonly string[];
  /** Entradas da linha de base sem rota correspondente (removida/renomeada) — a lista não apodrece. */
  readonly staleBaseline: readonly string[];
  /** Entradas da linha de base que JÁ têm acerto — aviso (convite a encolher a lista), nunca falha por si. */
  readonly paidOff: readonly string[];
  /** A própria linha de base cresceu além do teto travado. */
  readonly baselineOverflow: boolean;
  /** `false` se `newDebt`, `staleBaseline` ou `baselineOverflow` apontarem problema. */
  readonly ok: boolean;
}

export function checkRouteCoverage(
  routeKeys: readonly string[],
  hits: ReadonlySet<string>,
  baseline: ReadonlySet<string>,
  maxBaselineSize: number,
): RouteCoverageReport {
  const uncovered = routeKeys.filter((key) => !hits.has(key));
  const newDebt = uncovered.filter((key) => !baseline.has(key));
  const paidOff = [...baseline].filter((key) => !uncovered.includes(key));
  const staleBaseline = [...baseline].filter((key) => !routeKeys.includes(key));
  const baselineOverflow = baseline.size > maxBaselineSize;
  return { newDebt, staleBaseline, paidOff, baselineOverflow, ok: newDebt.length === 0 && staleBaseline.length === 0 && !baselineOverflow };
}
