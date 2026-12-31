/**
 * Tradução de `DriverManeuver` (F1) para o que a FAIXA DE INSTRUÇÃO (F4, `docs/plano-navegacao-no-app.md`
 * §3) desenha: qual ícone, girado quanto, e o rótulo em texto pt-BR — "a seta tem rótulo em texto ('vire à
 * direita')", para a informação não depender só do ícone/cor. Puro: sem React, sem Mapbox, testável com
 * `node:test` igual ao resto de `./guidance`.
 */
import type { DriverManeuver, DriverManeuverModifier } from '@vuumbora/api-client/driver';

export type ManeuverIconKind = 'arrow' | 'roundabout' | 'arrive' | 'depart' | 'uturn';

export interface ManeuverIconSpec {
  readonly kind: ManeuverIconKind;
  /** Graus, sentido horário, só usados quando `kind === 'arrow'` — os outros ícones já têm a forma certa. */
  readonly rotationDeg: number;
  /** pt-BR, ex. "Vire à direita" — rótulo de acessibilidade do ícone, independente do `banner.primary` do servidor. */
  readonly label: string;
}

const MODIFIER_ROTATION_DEG: Record<DriverManeuverModifier, number> = {
  straight: 0,
  slight_right: 30,
  right: 90,
  sharp_right: 135,
  slight_left: -30,
  left: -90,
  sharp_left: -135,
  uturn: 180,
};

const MODIFIER_LABEL: Record<DriverManeuverModifier, string> = {
  straight: 'Siga em frente',
  slight_right: 'Mantenha-se à direita',
  right: 'Vire à direita',
  sharp_right: 'Vire bem à direita',
  slight_left: 'Mantenha-se à esquerda',
  left: 'Vire à esquerda',
  sharp_left: 'Vire bem à esquerda',
  uturn: 'Faça o retorno',
};

/** Ícone + rotação + rótulo pt-BR para a manobra ATUAL — nunca lê `banner`/`street` (isso é do servidor, F1). */
export function maneuverIconSpec(maneuver: DriverManeuver): ManeuverIconSpec {
  if (maneuver.type === 'arrive') return { kind: 'arrive', rotationDeg: 0, label: 'Chegada ao destino' };
  if (maneuver.type === 'depart') return { kind: 'depart', rotationDeg: 0, label: 'Partida' };
  if (maneuver.type === 'uturn' || maneuver.modifier === 'uturn') return { kind: 'uturn', rotationDeg: 0, label: 'Faça o retorno' };
  if (maneuver.type === 'roundabout') {
    return { kind: 'roundabout', rotationDeg: 0, label: maneuver.exit !== undefined ? `Rotatória, saída ${maneuver.exit}` : 'Entre na rotatória' };
  }
  const modifier = maneuver.modifier ?? 'straight';
  const rotationDeg = MODIFIER_ROTATION_DEG[modifier];
  if (maneuver.type === 'fork') return { kind: 'arrow', rotationDeg, label: modifier === 'straight' ? 'Mantenha-se na via' : MODIFIER_LABEL[modifier] };
  if (maneuver.type === 'merge') return { kind: 'arrow', rotationDeg, label: modifier === 'straight' ? 'Entre na via' : MODIFIER_LABEL[modifier] };
  return { kind: 'arrow', rotationDeg, label: MODIFIER_LABEL[modifier] };
}
