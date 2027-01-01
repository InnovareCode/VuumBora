import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

/**
 * `true` quando a pessoa RECUSOU os avisos no celular. Antes o app ficava mudo sem dizer nada. Enquanto a pergunta do
 * sistema ainda pode aparecer, fica `false`. Relê ao voltar dos ajustes.
 */
export function useNotificationsOff(): boolean {
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    let alive = true;
    const read = () =>
      void Notifications.getPermissionsAsync().then(
        (permission) => {
          if (alive) setOff(!permission.granted && permission.status === 'denied');
        },
        () => undefined,
      );
    read();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
    });
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);
  return off;
}
