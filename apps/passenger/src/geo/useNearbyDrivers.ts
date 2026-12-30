import { useCallback, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { GeoPoint } from '@vuumbora/domain';
import { tokens } from '@vuumbora/ui';
import type { RideRoutePoint } from '../components/ride/RideRouteMap';
import { geoPort } from './geoClient';

/** O servidor guarda a resposta por 30 s; perguntar mais rápido que isto não traria nada novo. */
const REFRESH_MS = 20_000;
const NONE: readonly RideRoutePoint[] = [];

/**
 * Carros livres em volta de `point`, prontos para o mapa, enquanto a tela está à frente (pedido do dono, 30/12/2026). A posição é
 * aproximada, então eles não entram no enquadramento nem dizem quem vem. Falhou: nenhum carro, nunca um carro velho.
 */
export function useNearbyDrivers(point: GeoPoint | undefined, active = true): readonly RideRoutePoint[] {
  const [cars, setCars] = useState(NONE);
  // Duas casas (~1 km), como o servidor: o GPS oscilando não reinicia a consulta.
  const lat = active && point ? Number(point.latitude.toFixed(2)) : undefined;
  const lng = active && point ? Number(point.longitude.toFixed(2)) : undefined;

  useFocusEffect(
    useCallback(() => {
      if (lat === undefined || lng === undefined) return;
      let stopped = false;
      const load = async () => {
        if (AppState.currentState === 'background') return;
        const result = await geoPort.nearbyDrivers({ lat, lng }).catch(() => undefined);
        if (stopped) return;
        setCars(result?.ok ? result.data.drivers.map(toMarker) : NONE);
      };
      void load();
      const timer = setInterval(() => void load(), REFRESH_MS);
      return () => {
        stopped = true;
        clearInterval(timer);
        setCars(NONE);
      };
    }, [lat, lng]),
  );

  return cars;
}

function toMarker({ lat, lng }: { readonly lat: number; readonly lng: number }): RideRoutePoint {
  return { id: `near-${lat},${lng}`, coordinate: { latitude: lat, longitude: lng }, color: tokens.color.map.route, kind: 'nearby', fit: false };
}
