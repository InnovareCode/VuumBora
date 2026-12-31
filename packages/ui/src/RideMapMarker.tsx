import { memo } from 'react';
import { Image, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { theme, tokens } from '@vuumbora/tokens';
import vehicleSource from '../assets/map/vehicle.png';

export type RideMarkerKind = 'passenger' | 'destination' | 'driver' | 'nearby';

/** Desenhada numa grade de 36×52. Exportado para o mapa web (`rideMapMarkerSvg.ts`) rasterizar o MESMO desenho — não mexa aqui sem conferir lá. */
export const PERSON = { width: 34, height: 49 };
/** Maior que os outros: é o que a pessoa acompanha. Tamanho nativo do recorte (`tools/brand-assets/map-vehicle.py`). Exportado — ver nota do `PERSON`. */
export const VEHICLE = { width: 76, height: 66 };
/** Carros livres por perto: a mesma marca, menor, para não disputar com o passageiro nem com o motorista da corrida. Exportado — ver nota do `PERSON`. */
export const NEARBY = { width: 46, height: 40 };

/** Ponta do alfinete dentro do recorte: é ela que marca a posição, não o meio da imagem. */
const VEHICLE_ANCHOR = { x: 0.61, y: 0.9 };
/** Menor que a pessoa e que o carro (dono, 30/12/2026: com 44 ficou grande demais). Desenhada numa grade de 44×48. Exportado — ver nota do `PERSON`. */
export const FLAG = { width: 26, height: 28 };

export const MARKER_ANCHOR: Record<RideMarkerKind, { readonly x: number; readonly y: number }> = {
  passenger: { x: 18 / 36, y: 46 / 52 },
  destination: { x: 6 / 44, y: 45 / 48 },
  driver: VEHICLE_ANCHOR,
  nearby: VEHICLE_ANCHOR,
};

/** Folga ao enquadrar para o marcador inteiro caber: ele sobe e avança para a esquerda a partir do ponto que marca. */
export const MARKER_FIT_MARGIN = { top: VEHICLE.height + 8, bottom: 24, left: Math.ceil(VEHICLE.width * VEHICLE_ANCHOR.x) + 8, right: 40 };

/**
 * Marcadores da corrida sobre o mapa, nas cores da marca (pedido do dono, 30/12/2026): o passageiro em pé na rua chamando o carro, na origem,
 * bandeira de chegada no destino e o próprio símbolo da VuumBora na posição do motorista (nenhum com disco). Decorativos para o
 * leitor de tela: a fase, os endereços e a previsão estão no painel. Quem ancora no mapa é o `RideRouteMap`.
 */
export const RideMapMarker = memo(function RideMapMarker({ kind }: { readonly kind: RideMarkerKind }) {
  if (kind === 'driver' || kind === 'nearby') return <Image source={vehicleSource} style={kind === 'driver' ? VEHICLE : NEARBY} accessible={false} importantForAccessibility="no" />;
  if (kind === 'destination') return <FinishFlag />;
  return <HailingPerson />;
});

/** Tronco, pernas e braços como traços grossos: `[caminho, espessura]`. O contorno é o mesmo desenho, mais grosso, por baixo. Exportado — ver nota do `PERSON`. */
export const LIMBS = [
  ['M18 20V29', 11],
  ['M15.3 30L14.6 44', 5],
  ['M20.7 30L21.4 44', 5],
  ['M12.6 18.5L9 29', 4],
  ['M23.4 18.5L30 8.5', 4],
] as const;
export const OUTLINE = 3;

/** De corpo inteiro, com o anel do chão igual ao do carro: é ele que marca o ponto de embarque. */
function HailingPerson() {
  const ink = theme.role.screen;
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg width={PERSON.width} height={PERSON.height} viewBox="0 0 36 52">
        <Ellipse cx={18} cy={46} rx={13} ry={4.5} fill={theme.role.textPrimary} stroke={ink} strokeWidth={1.5} />
        <Ellipse cx={18} cy={46} rx={8.5} ry={2.4} fill={ink} />
        {([[ink, OUTLINE], [tokens.color.map.route, 0]] as const).map(([color, extra]) => (
          <G key={extra} stroke={color} strokeLinecap="round">
            {LIMBS.map(([d, width]) => (
              <Path key={d} d={d} strokeWidth={width + extra} />
            ))}
            <Circle cx={18} cy={8} r={5.5 + extra / 2} fill={color} stroke="none" />
          </G>
        ))}
      </Svg>
    </View>
  );
}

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
