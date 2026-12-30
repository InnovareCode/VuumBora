import { memo, useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { theme } from '@vuumbora/ui';
import { VUUMBORA_MAP_STYLE_LABELED } from '../ride/mapStyle';
import type { PinPickerMapCenter, PinPickerMapProps } from './PinPickerMap';

const token = process.env['EXPO_PUBLIC_MAPBOX_TOKEN'] ?? '';
const DEFAULT_ZOOM = 16;
/** Graus (~1 m no equador) — abaixo disso, tratamos como "é o mesmo centro" e não reaplicamos. */
const SAME_CENTER_EPSILON = 0.00001;

function isSameCenter(a: PinPickerMapCenter, b: mapboxgl.LngLat): boolean {
  return Math.abs(a.latitude - b.lat) < SAME_CENTER_EPSILON && Math.abs(a.longitude - b.lng) < SAME_CENTER_EPSILON;
}

/** Mesma API de `PinPickerMap.tsx` (nativo) — ver ali o porquê do design. Aqui, `mapboxgl` direto. */
export const PinPickerMap = memo(function PinPickerMap({ center, onUserPan, coveredBottom = 0, testID }: PinPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const onUserPanRef = useRef(onUserPan);
  onUserPanRef.current = onUserPan;

  useEffect(() => {
    if (!containerRef.current || !token) return undefined;
    mapboxgl.accessToken = token;
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: VUUMBORA_MAP_STYLE_LABELED as unknown as mapboxgl.Style,
      center: center ? [center.longitude, center.latitude] : [0, 0],
      zoom: DEFAULT_ZOOM,
      attributionControl: false,
    });
    // Compacta: só o "i", que abre os créditos.
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right');
    mapRef.current = map;
    // Mesma rede de segurança do `RideRouteMap.web`: estilo próprio falhou, volta ao de fábrica.
    let fellBack = false;
    map.on('error', (event) => {
      if (fellBack || !event.error?.message?.toLowerCase().includes('style')) return;
      fellBack = true;
      map.setStyle('mapbox://styles/mapbox/dark-v11');
    });
    map.on('dragend', () => {
      const { lat, lng } = map.getCenter();
      onUserPanRef.current({ latitude: lat, longitude: lng });
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o mapa nasce uma vez; `center` depois disso é tratado no efeito abaixo.
  }, []);

  // Setas (`PinPicker`) ou o centro inicial (área atendida) mudam `center` por FORA do mapa — reflete aqui. Pula
  // quando o próprio arrasto já deixou o mapa nesse centro (senão a easeTo brigaria com a inércia do gesto).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !center) return;
    if (isSameCenter(center, map.getCenter())) return;
    map.easeTo({ center: [center.longitude, center.latitude], duration: 300 });
  }, [center]);

  // Créditos do Mapbox acima do painel (tipo local e estreito: o `tsconfig` do app não tem `lib: dom`, ver `RideRouteMap.web`).
  useEffect(() => {
    const container = containerRef.current as unknown as { querySelector(selector: string): { style: { marginBottom: string } } | null } | null;
    for (const corner of ['.mapboxgl-ctrl-bottom-left', '.mapboxgl-ctrl-bottom-right']) {
      const element = container?.querySelector(corner);
      if (element) element.style.marginBottom = `${coveredBottom}px`;
    }
  }, [coveredBottom]);

  if (!token) {
    return (
      <View style={styles.fallback} testID={testID}>
        <Text style={styles.fallbackText}>Mapa indisponível</Text>
      </View>
    );
  }

  return <div ref={containerRef} data-testid={testID} style={{ width: '100%', height: '100%' }} />;
});

const styles = StyleSheet.create({
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.surfaceElevated },
  fallbackText: { color: theme.role.textMuted },
});
