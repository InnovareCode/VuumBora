import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Mapbox, { Camera, MapView, PointAnnotation } from '@rnmapbox/maps';
import { theme } from '@vuumbora/ui';

const token = process.env['EXPO_PUBLIC_MAPBOX_TOKEN'] ?? '';
if (token) Mapbox.setAccessToken(token);

const PADDING = 56;
const SINGLE_POINT_ZOOM = 15;
const DOT_SIZE = 16;

export interface RideRoutePoint {
  readonly id: string;
  readonly coordinate: { readonly latitude: number; readonly longitude: number };
  readonly color: string;
}

export interface RideRouteMapProps {
  /** 1+ pontos (embarque/destino) — o mapa se ajusta a todos de uma vez. */
  readonly points: readonly RideRoutePoint[];
  /** Descreve o que o mapa mostra DE VERDADE — nunca "ilustrativo": o mapa é real (A6). */
  readonly accessibilityLabel: string;
  readonly testID?: string;
}

function boundsFor(points: readonly RideRoutePoint[]) {
  const lats = points.map((point) => point.coordinate.latitude);
  const lngs = points.map((point) => point.coordinate.longitude);
  return {
    ne: [Math.max(...lngs), Math.max(...lats)] as [number, number],
    sw: [Math.min(...lngs), Math.min(...lats)] as [number, number],
    paddingLeft: PADDING,
    paddingRight: PADDING,
    paddingTop: PADDING,
    paddingBottom: PADDING,
  };
}

/**
 * Mapa real (Mapbox) da corrida em andamento (M09, A6, 03/12/2026) — substitui a ausência total
 * de mapa que a fase `in_progress` de `corrida.tsx` tinha (só um cartão de texto). Os pontos vêm
 * de `MOCK_PICKUP_POINT`/`MOCK_DESTINATION_POINT` (mesma corrida de demonstração do resto da
 * tela, já com `MockBadge "corrida de demonstração"`) — o mapa em si é infraestrutura real, só os
 * DADOS da corrida é que são mock enquanto não há `DriverTripPort` ligado a um backend de verdade.
 */
export const RideRouteMap = memo(function RideRouteMap({ points, accessibilityLabel, testID }: RideRouteMapProps) {
  if (!token || points.length === 0) {
    return (
      <View style={styles.fallback} accessibilityRole="image" accessibilityLabel={accessibilityLabel} testID={testID}>
        <Text style={styles.fallbackText}>Mapa indisponível</Text>
      </View>
    );
  }

  const first = points[0]!;

  return (
    <View style={styles.root} accessibilityRole="image" accessibilityLabel={accessibilityLabel} testID={testID}>
      <MapView style={styles.map} styleURL={Mapbox.StyleURL.Dark} scaleBarEnabled={false} pitchEnabled={false}>
        {points.length > 1 ? (
          <Camera bounds={boundsFor(points)} animationDuration={0} />
        ) : (
          <Camera centerCoordinate={[first.coordinate.longitude, first.coordinate.latitude]} zoomLevel={SINGLE_POINT_ZOOM} animationDuration={0} />
        )}
        {points.map((point) => (
          <PointAnnotation key={point.id} id={point.id} coordinate={[point.coordinate.longitude, point.coordinate.latitude]}>
            <View style={[styles.dot, { backgroundColor: point.color }]} />
          </PointAnnotation>
        ))}
      </MapView>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  map: { flex: 1 },
  dot: { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2, borderWidth: 2, borderColor: theme.role.screen },
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.surfaceElevated },
  fallbackText: { color: theme.role.textMuted },
});
