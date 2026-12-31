import { memo } from 'react';
import { View } from 'react-native';
import { ArrowUp, Flag, Navigation, RotateCw, Undo2 } from 'lucide-react-native';
import { maneuverIconSpec, type DriverManeuver, type ManeuverIconKind } from '../../navigation/guidance';

const ICON_BY_KIND: Record<ManeuverIconKind, typeof ArrowUp> = {
  arrow: ArrowUp,
  roundabout: RotateCw,
  arrive: Flag,
  depart: Navigation,
  uturn: Undo2,
};

export interface ManeuverIconProps {
  readonly maneuver: DriverManeuver;
  readonly size?: number;
  readonly color: string;
  readonly testID?: string;
}

/**
 * A seta (ou bandeira/rotatória/retorno) da faixa de instrução (F4) — `maneuverIconSpec` decide o ícone, a
 * rotação e o RÓTULO EM TEXTO (plano §3: "a informação não depende só da cor"). `accessibilityRole="image"` com
 * esse rótulo: quem usa leitor de tela ouve "Vire à direita", não só chega a um ícone mudo.
 */
export const ManeuverIcon = memo(function ManeuverIcon({ maneuver, size = 28, color, testID }: ManeuverIconProps) {
  const spec = maneuverIconSpec(maneuver);
  const Icon = ICON_BY_KIND[spec.kind];
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={spec.label}
      testID={testID}
      style={spec.kind === 'arrow' ? { transform: [{ rotate: `${spec.rotationDeg}deg` }] } : undefined}
    >
      <Icon size={size} color={color} strokeWidth={2.25} />
    </View>
  );
});
