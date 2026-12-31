import { memo } from 'react';
import { View } from 'react-native';
import { RideMapMarker, type RideMarkerKind } from './RideMapMarker';

export interface RouteMarkerIconProps {
  readonly kind: RideMarkerKind;
  /** Altura final do ícone, em pt. */
  readonly size: number;
  readonly testID?: string;
}

/** Altura nativa de cada marcador (ver `RideMapMarker.tsx`) — a base do fator de escala abaixo. */
const NATIVE_HEIGHT: Record<RideMarkerKind, number> = { passenger: 49, destination: 28, driver: 66, nearby: 40 };

/**
 * Os três ícones do mapa (`RideMapMarker` — "o que não pode se perder" em
 * `docs/visual-seis-regras.md`: passageiro na origem, motorista com a logo, destino com a bandeira),
 * em tamanho pequeno pra usar FORA do mapa: na barra "trajeto em uma linha" (`RouteProgressBar`) e
 * junto dos rótulos Origem/Embarque/Destino do painel. Ordem do dono, 31/12/2026: não trocar por
 * ponto, alfinete ou ícone de biblioteca — por isso isto só ENCOLHE a arte original ao redor do
 * centro (`transform: scale`), sem tocar em `RideMapMarker.tsx` nem redesenhar nada.
 */
export const RouteMarkerIcon = memo(function RouteMarkerIcon({ kind, size, testID }: RouteMarkerIconProps) {
  const scale = size / NATIVE_HEIGHT[kind];
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} testID={testID}>
      <View style={{ transform: [{ scale }] }}>
        <RideMapMarker kind={kind} />
      </View>
    </View>
  );
});
