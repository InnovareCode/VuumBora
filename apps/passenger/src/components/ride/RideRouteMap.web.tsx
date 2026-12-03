import { memo, useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { theme } from '@vuumbora/ui';
import type { RideRouteMapProps } from './RideRouteMap';

const token = process.env['EXPO_PUBLIC_MAPBOX_TOKEN'] ?? '';
const PADDING = 56;
const SINGLE_POINT_ZOOM = 15;

/** Mesma API de `RideRouteMap.tsx` (nativo) — ver ali o porquê do design. Aqui, `mapbox-gl` direto. */
export const RideRouteMap = memo(function RideRouteMap({ points, accessibilityLabel, testID }: RideRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);

  useEffect(() => {
    if (!containerRef.current || !token || points.length === 0) return undefined;
    mapboxgl.accessToken = token;
    const first = points[0]!;
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: 'mapbox://styles/mapbox/dark-v11',
      center: [first.coordinate.longitude, first.coordinate.latitude],
      zoom: SINGLE_POINT_ZOOM,
    });
    mapRef.current = map;
    return () => {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o mapa nasce uma vez com o 1º ponto; mudanças de `points` são tratadas no efeito abaixo.
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // `color` (não um `element` feito à mão com `document.createElement`): este app não tem a lib
    // DOM habilitada no `tsconfig` (canário deliberado contra código web colar em arquivo nativo,
    // ver `tsconfig.json`) — o pino padrão do Mapbox GL JS, só tingido pela cor do token, evita
    // precisar dela.
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = points.map((point) =>
      new mapboxgl.Marker({ color: point.color }).setLngLat([point.coordinate.longitude, point.coordinate.latitude]).addTo(map),
    );

    if (points.length > 1) {
      const bounds = points.reduce(
        (acc, point) => acc.extend([point.coordinate.longitude, point.coordinate.latitude]),
        new mapboxgl.LngLatBounds([points[0]!.coordinate.longitude, points[0]!.coordinate.latitude], [points[0]!.coordinate.longitude, points[0]!.coordinate.latitude]),
      );
      map.fitBounds(bounds, { padding: PADDING, duration: 0 });
    } else if (points.length === 1) {
      map.jumpTo({ center: [points[0]!.coordinate.longitude, points[0]!.coordinate.latitude], zoom: SINGLE_POINT_ZOOM });
    }
  }, [points]);

  if (!token || points.length === 0) {
    return (
      <View style={styles.fallback} accessibilityRole="image" accessibilityLabel={accessibilityLabel} testID={testID}>
        <Text style={styles.fallbackText}>Mapa indisponível</Text>
      </View>
    );
  }

  return <div ref={containerRef} data-testid={testID} role="img" aria-label={accessibilityLabel} style={{ width: '100%', height: '100%' }} />;
});

const styles = StyleSheet.create({
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.surfaceElevated },
  fallbackText: { color: theme.role.textMuted },
});
