import { useEffect } from 'react';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

const TAG = 'corrida';

/** Segura a tela acesa enquanto `active` (pedido do dono, 30/12/2026). O botão de ligar do celular continua apagando a tela. */
export function useScreenAwake(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    // Recusado (navegador sem suporte): a tela só apaga no tempo normal.
    void activateKeepAwakeAsync(TAG).catch(() => undefined);
    return () => void deactivateKeepAwake(TAG).catch(() => undefined);
  }, [active]);
}
