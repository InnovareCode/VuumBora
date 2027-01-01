/**
 * iOS/Android: leitura real pelo `expo-location` (módulo nativo, ~58.0.23). Permissão "só durante o uso" já
 * configurada em `app.config.ts` (textos do diálogo do sistema); nada a adicionar aqui para o `prebuild`.
 *
 * Espelha o contrato do `locationPort.web.ts`: `permission()` NUNCA pergunta nada ao sistema (só lê o estado atual,
 * para a P03 mostrar a pré-permissão antes do diálogo nativo); é `currentPosition()` quem pede — no primeiro toque em
 * "Permitir" (ficha P03 §5), `requestForegroundPermissionsAsync` é que abre o diálogo do sistema.
 */
import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { createAccuracyPrompt } from './accuracyPrompt';
import type { LocationFix, LocationPermission, LocationPort } from './locationPort.types';

/** Mesmo prazo do `locationPort.web.ts`: além disso, a P03 mostra "Não achamos sua localização" com "Tentar de novo". */
const POSITION_TIMEOUT_MS = 10_000;
/** Mesma regra do `locationPort.web.ts` (achado da Íris na G6): só a leitura automática aceita posição guardada. */
const POSITION_MAX_AGE_MS = 60_000;

const TIMEOUT_SENTINEL = Symbol('locationPort.timeout');

/** Só existe no Android; no iPhone a precisão faz parte da própria permissão. */
const offerBetterAccuracy = createAccuracyPrompt({
  networkEnabled: async () => Platform.OS !== 'android' || (await Location.getProviderStatusAsync()).networkAvailable !== false,
  prompt: () => Location.enableNetworkProviderAsync(),
});

function toLocationFix(location: Location.LocationObject): LocationFix {
  const { latitude, longitude, accuracy } = location.coords;
  return {
    ok: true,
    lat: latitude,
    lng: longitude,
    ...(accuracy !== null && Number.isFinite(accuracy) ? { accuracyM: Math.round(accuracy) } : {}),
  };
}

/** `getCurrentPositionAsync` não tem prazo próprio: sem isto, GPS fraco deixaria a P03 em `locating` para sempre. */
function withTimeout(promise: Promise<Location.LocationObject>): Promise<Location.LocationObject> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(TIMEOUT_SENTINEL), POSITION_TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function permission(): Promise<LocationPermission> {
  const response = await Location.getForegroundPermissionsAsync();
  if (response.status === Location.PermissionStatus.GRANTED) return 'granted';
  if (response.status === Location.PermissionStatus.DENIED) return response.canAskAgain ? 'prompt' : 'denied';
  return 'prompt';
}

async function currentPosition(options?: { readonly fresh?: boolean }): Promise<LocationFix> {
  const request = await Location.requestForegroundPermissionsAsync();
  if (request.status !== Location.PermissionStatus.GRANTED) return { ok: false, reason: 'denied' };

  // Leitura automática (abrir a P03/P04): aceita posição de até 1 min, igual à web. "Centralizar no meu local"/"Tentar
  // de novo" pedem `fresh` e pulam direto para a leitura nova.
  if (!options?.fresh) {
    try {
      const cached = await Location.getLastKnownPositionAsync({ maxAge: POSITION_MAX_AGE_MS });
      if (cached) return toLocationFix(cached);
    } catch {
      // Sem posição guardada (ou falhou lendo): segue para a leitura nova abaixo.
    }
  }

  try {
    await offerBetterAccuracy(); // fora do prazo da leitura: a pessoa pode demorar a responder
    const location = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }));
    return toLocationFix(location);
  } catch (error) {
    if (error === TIMEOUT_SENTINEL) return { ok: false, reason: 'timeout' };
    return { ok: false, reason: 'position_unavailable' };
  }
}

/** Idade máxima da posição que acompanha um alerta de emergência: mais velha que isso, apontaria o lugar errado. */
const LAST_KNOWN_MAX_AGE_MS = 120_000;

async function lastKnownPosition(): Promise<{ readonly lat: number; readonly lng: number } | null> {
  if ((await permission()) !== 'granted') return null;
  const location = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS });
  return location ? { lat: location.coords.latitude, lng: location.coords.longitude } : null;
}

export const locationPort: LocationPort = { permission, currentPosition, lastKnownPosition };
