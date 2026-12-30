import { memo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { theme, tokens } from '@vuumbora/ui';
import vehicleSource from '../../../assets/map/vehicle.png';

export type RideMarkerKind = 'passenger' | 'destination' | 'driver';

const SIZE = 40;
/** Maior que os outros: é o que a pessoa acompanha. Tamanho nativo do recorte (`tools/brand-assets/map-vehicle.py`). */
const VEHICLE = { width: 76, height: 66 };
const INNER = SIZE - 4;

/** Ponta do alfinete dentro do recorte: é ela que marca a posição, não o meio da imagem. */
export const VEHICLE_ANCHOR = { x: 0.61, y: 0.9 };

/**
 * Marcadores da corrida sobre o mapa, nas cores da marca (pedido do dono, 30/12/2026): avatar do passageiro na origem,
 * bandeira de chegada no destino e o próprio símbolo da VuumBora, sem disco, na posição do motorista. Decorativos para o
 * leitor de tela: a fase, os endereços e a previsão estão no painel. Quem ancora no mapa é o `RideRouteMap`.
 */
export const RideMapMarker = memo(function RideMapMarker({ kind }: { readonly kind: RideMarkerKind }) {
  if (kind === 'driver') return <Image source={vehicleSource} style={VEHICLE} accessible={false} importantForAccessibility="no" />;
  const ink = theme.role.screen;
  return (
    <View
      style={[styles.disc, kind === 'destination' ? styles.destination : styles.passenger]}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      {kind === 'destination' ? (
        <FinishFlag />
      ) : (
        <Svg width={INNER} height={INNER} viewBox="0 0 36 36">
          <Circle cx={18} cy={14.5} r={6} fill={ink} />
          <Path d="M5.5 36 C5.5 27.5 11 23 18 23 C25 23 30.5 27.5 30.5 36 Z" fill={ink} />
        </Svg>
      )}
    </View>
  );
});

/** Bandeira quadriculada: 4 x 3 casas, claras e escuras alternadas, num mastro. */
function FinishFlag() {
  return (
    <Svg width={INNER} height={INNER} viewBox="0 0 36 36">
      <Rect x={9} y={8} width={2.6} height={21} rx={1.3} fill={tokens.color.map.route} />
      <Rect x={11.6} y={8} width={16} height={12} fill={theme.role.textPrimary} />
      {[0, 1, 2].flatMap((row) =>
        [0, 1, 2, 3].filter((col) => (row + col) % 2 === 0).map((col) => (
          <Rect key={`${row}-${col}`} x={11.6 + col * 4} y={8 + row * 4} width={4} height={4} fill={theme.role.screen} />
        )),
      )}
    </Svg>
  );
}

const styles = StyleSheet.create({
  disc: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  passenger: { backgroundColor: tokens.color.map.route, borderColor: theme.role.screen },
  destination: { backgroundColor: theme.role.screen, borderColor: tokens.color.map.route },
});
