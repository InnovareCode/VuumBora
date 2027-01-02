/** Câmera do mapa durante a corrida, escolhida em Aparência. Seguir o carro é o padrão (pedido do dono, 01/01/2027). */
import { useCallback, useState, useSyncExternalStore } from 'react';
import { readDeviceSetting, saveDeviceSetting } from '@vuumbora/tokens';

export type MapCamera = 'follow' | 'overview';

const KEY = 'vuumbora.camera-do-mapa';
let saved: MapCamera = readDeviceSetting(KEY) === 'overview' ? 'overview' : 'follow';
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const current = () => saved;

export function useMapCamera(): MapCamera {
  return useSyncExternalStore(subscribe, current, current);
}

export function useMapCameraChoice(): { readonly camera: MapCamera; readonly failed: boolean; readonly choose: (next: MapCamera) => void } {
  const camera = useMapCamera();
  const [failed, setFailed] = useState(false);
  const choose = useCallback((next: MapCamera) => {
    try {
      saveDeviceSetting(KEY, next);
    } catch {
      setFailed(true);
      return;
    }
    saved = next;
    setFailed(false);
    listeners.forEach((listener) => listener());
  }, []);
  return { camera, failed, choose };
}
