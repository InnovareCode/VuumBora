/** Proporção padrão de altura de linha quando o estilo não precisa de uma própria. */
const RATIO = 1.3;

export interface FontScaling {
  /** Tamanho de letra escolhido no aparelho: 1 = normal, 2 = máximo do Android. */
  readonly fontScale: number;
  /** Do Android 14 em diante o aumento é por tabela: quanto maior o valor, menos ele cresce. */
  readonly nonLinear: boolean;
}

/**
 * A altura de linha (22 para letra 16) é um valor maior que a letra, então no Android 14+ cresce MENOS que ela e a linha
 * fica mais baixa que o texto: com a letra no máximo, as pernas de "g", "p" e "ç" saíam cortadas em todas as telas
 * (medido em 01/01/2027). A folga compensa isso e é zero na letra normal.
 */
export function lineHeightFor(fontSize: number, { fontScale, nonLinear }: FontScaling): number {
  const extra = nonLinear && fontScale > 1 ? (fontSize >= 18 ? 0.4 : 0.2) * Math.min(1, fontScale - 1) : 0;
  return Math.round(fontSize * (RATIO + extra));
}
