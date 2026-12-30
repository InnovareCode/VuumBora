import { memo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { theme, tokens } from '@vuumbora/ui';
import vehicleSource from '../../../assets/map/vehicle.png';

export type RideMarkerKind = 'passenger' | 'destination' | 'driver' | 'nearby';

const SIZE = 40;
/** Maior que os outros: é o que a pessoa acompanha. Tamanho nativo do recorte (`tools/brand-assets/map-vehicle.py`). */
const VEHICLE = { width: 76, height: 66 };
/** Carros livres por perto: a mesma marca, menor, para não disputar com o passageiro nem com o motorista da corrida. */
const NEARBY = { width: 46, height: 40 };
const INNER = SIZE - 4;

/** Ponta do alfinete dentro do recorte: é ela que marca a posição, não o meio da imagem. */
const VEHICLE_ANCHOR = { x: 0.61, y: 0.9 };
/** Menor que o avatar e que o carro (dono, 30/12/2026: com 44 ficou grande demais). Desenhada numa grade de 44×48. */
const FLAG = { width: 26, height: 28 };

export const MARKER_ANCHOR: Record<RideMarkerKind, { readonly x: number; readonly y: number }> = {
  passenger: { x: 0.5, y: 0.5 },
  destination: { x: 6 / 44, y: 45 / 48 },
  driver: VEHICLE_ANCHOR,
  nearby: VEHICLE_ANCHOR,
};

/**
 * Marcadores da corrida sobre o mapa, nas cores da marca (pedido do dono, 30/12/2026): avatar do passageiro na origem,
 * bandeira de chegada no destino e o próprio símbolo da VuumBora na posição do motorista (os dois sem disco). Decorativos para o
 * leitor de tela: a fase, os endereços e a previsão estão no painel. Quem ancora no mapa é o `RideRouteMap`.
 */
export const RideMapMarker = memo(function RideMapMarker({ kind }: { readonly kind: RideMarkerKind }) {
  if (kind === 'driver' || kind === 'nearby') return <Image source={vehicleSource} style={kind === 'driver' ? VEHICLE : NEARBY} accessible={false} importantForAccessibility="no" />;
  if (kind === 'destination') return <FinishFlag />;
  const ink = theme.role.screen;
  return (
    <View style={styles.passenger} accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg width={INNER} height={INNER} viewBox="0 0 36 36">
        <Circle cx={18} cy={14.5} r={6} fill={ink} />
        <Path d="M5.5 36 C5.5 27.5 11 23 18 23 C25 23 30.5 27.5 30.5 36 Z" fill={ink} />
      </Svg>
    </View>
  );
});

/** Bandeira quadriculada solta no mapa: o contorno escuro a separa das ruas, e o pé do mastro marca o destino. */
function FinishFlag() {
  const ink = theme.role.screen;
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg width={FLAG.width} height={FLAG.height} viewBox="0 0 44 48">
        <Rect x={2} y={1} width={8} height={46} rx={4} fill={ink} />
        <Rect x={4} y={3} width={39} height={28} rx={3} fill={ink} />
        <Rect x={4} y={3} width={4} height={42} rx={2} fill={tokens.color.map.route} />
        <Rect x={9} y={5} width={32} height={24} fill={theme.role.textPrimary} />
        {[0, 1, 2].flatMap((row) =>
          [0, 1, 2, 3].filter((col) => (row + col) % 2 === 0).map((col) => (
            <Rect key={`${row}-${col}`} x={9 + col * 8} y={5 + row * 8} width={8} height={8} fill={ink} />
          )),
        )}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  passenger: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: tokens.color.map.route,
    borderColor: theme.role.screen,
  },
});
