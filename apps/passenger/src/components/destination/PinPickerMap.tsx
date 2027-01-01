import { memo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Mapbox, { Camera, MapView } from '@rnmapbox/maps';
import { colorScheme, theme, VUUMBORA_MAP_STYLE_JSON } from '@vuumbora/ui';

const token = process.env['EXPO_PUBLIC_MAPBOX_TOKEN'] ?? '';
if (token) Mapbox.setAccessToken(token);

const DEFAULT_ZOOM = 16;

export interface PinPickerMapCenter {
  readonly latitude: number;
  readonly longitude: number;
}

export interface PinPickerMapProps {
  /** `undefined` enquanto o centro inicial ainda não chegou (ver `PinPicker`, área atendida). */
  readonly center: PinPickerMapCenter | undefined;
  /**
   * Disparado só quando a PESSOA arrasta o mapa — nunca eco da própria `center` que acabamos de
   * aplicar (setas, ou ponto inicial), para não entrar em loop com a `Camera` controlada abaixo.
   */
  readonly onUserPan: (center: PinPickerMapCenter) => void;
  /** Quanto do pé do mapa fica atrás do painel: logo e créditos do Mapbox sobem isso, para nunca ficarem cobertos. */
  readonly coveredBottom?: number;
  readonly testID?: string;
}

/**
 * Mapa real (Mapbox) por trás do pino FIXO no centro da tela (`PinPicker` desenha o balão/pino —
 * este componente só é o fundo que se move). Arrastar o mapa é o gesto principal agora que existe
 * SDK de verdade (A6); as setas de 50 m continuam funcionando (alternativa acessível, WCAG 2.5.7) —
 * as duas vias chamam o MESMO `setPoint` em `PinPicker.tsx`, então mover por seta também recentraliza
 * o mapa (prop `center` controla a `Camera`, declarativa — reaplicar o mesmo centro depois de um
 * arrasto do usuário é um "snap" de distância zero, imperceptível).
 */
export const PinPickerMap = memo(function PinPickerMap({ center, onUserPan, coveredBottom = 0, testID }: PinPickerMapProps) {
  // Estilo da marca com nome de rua; se falhar ao carregar, volta ao de fábrica (mesma rede do `RideRouteMap`).
  const [styleFallback, setStyleFallback] = useState(false);
  if (!token) {
    return (
      <View style={styles.fallback} testID={testID}>
        <Text style={styles.fallbackText}>Mapa indisponível</Text>
      </View>
    );
  }

  // `isUserInteraction` é deprecated pelo pacote (pede `CameraGestureObserver#onCameraChanged`),
  // mas ainda funciona e é o que já temos sem subir outra API — suficiente para distinguir "a
  // pessoa arrastou" de "a Camera obedeceu a prop" (não dá pra confundir os dois sem isso).
  // Tipo solto (não `RegionPayload`, que o pacote não exporta na raiz): só os dois campos usados.
  function handleRegionDidChange(feature: { geometry: { coordinates: number[] }; properties: { isUserInteraction?: boolean } }) {
    if (!feature.properties.isUserInteraction) return;
    const [longitude, latitude] = feature.geometry.coordinates;
    if (longitude === undefined || latitude === undefined) return;
    onUserPan({ latitude, longitude });
  }

  return (
    <MapView
      style={styles.map}
      testID={testID}
      {...(styleFallback ? { styleURL: (colorScheme === 'light' ? Mapbox.StyleURL.Light : Mapbox.StyleURL.Dark) } : { styleJSON: VUUMBORA_MAP_STYLE_JSON })}
      onMapLoadingError={() => setStyleFallback(true)}
      scaleBarEnabled={false}
      logoPosition={{ bottom: 8 + coveredBottom, left: 8 }}
      attributionPosition={{ bottom: 8 + coveredBottom, right: 8 }}
      onRegionDidChange={handleRegionDidChange}
    >
      {center ? <Camera centerCoordinate={[center.longitude, center.latitude]} zoomLevel={DEFAULT_ZOOM} animationDuration={300} /> : null}
    </MapView>
  );
});

const styles = StyleSheet.create({
  map: { flex: 1 },
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.surfaceElevated },
  fallbackText: { color: theme.role.textMuted },
});
