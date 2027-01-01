/**
 * iOS/Android: leitura e captura contínua pelo `expo-location` (módulo nativo, ~58.0.24) + `expo-task-manager`
 * (~58.0.17). Permissão "só durante o uso" (`app.config.ts`, plugin `expo-location`) — este app NUNCA pede
 * `ACCESS_BACKGROUND_LOCATION`.
 *
 * **Como a captura sobrevive ao app em segundo plano sem a permissão "o tempo todo":** no Android,
 * `startLocationUpdatesAsync` com `foregroundService` sobe um SERVIÇO EM PRIMEIRO PLANO (notificação fixa
 * "Você está online") — confirmado lendo o código nativo do pacote (`node_modules/expo-location/android/
 * src/main/java/expo/modules/location/LocationModule.kt`, função `startLocationUpdatesAsync`): "as a
 * user-initiated foreground service with notification, this does NOT require the background location
 * permission". Só exige `FOREGROUND_SERVICE`/`FOREGROUND_SERVICE_LOCATION` (permissões normais, concedidas
 * na instalação) e que a chamada comece com o app em PRIMEIRO plano (`AppForegroundedSingleton`) — verdade
 * sempre que o motorista liga pela própria Home.
 *
 * Espelha o contrato de `locationPort.ts` do passageiro onde faz sentido (`permission()` nunca pergunta,
 * `currentPosition()` é quem pede) — mas esta porta também liga/desliga a captura CONTÍNUA
 * (`startTracking`/`stopTracking`), que o passageiro não precisa.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { createAccuracyPrompt } from './accuracyPrompt';
import { DRIVER_LOCATION_TASK_NAME, setDriverLocationTaskListener } from './driverLocationTask';
import {
  createTrackingQueue,
  toDriverPositionFix,
  type DriverLocationPermission,
  type DriverLocationPort,
  type DriverLocationTrackingOptions,
  type DriverPositionFix,
  type DriverPositionResult,
  type DriverTrackingStartResult,
} from './driverLocationPort.types';

/** Mesmo prazo do `locationPort.ts` do passageiro. */
const POSITION_TIMEOUT_MS = 10_000;
const TIMEOUT_SENTINEL = Symbol('driverLocationPort.timeout');

/** Só existe no Android; no iPhone a precisão faz parte da própria permissão. */
const offerBetterAccuracy = createAccuracyPrompt({
  networkEnabled: async () => Platform.OS !== 'android' || (await Location.getProviderStatusAsync()).networkAvailable !== false,
  prompt: () => Location.enableNetworkProviderAsync(),
});

function toFix(location: Location.LocationObject): DriverPositionFix {
  const { latitude, longitude, heading, speed, accuracy } = location.coords;
  return toDriverPositionFix({ latitude, longitude, heading, speed, accuracy, timestampMs: location.timestamp, mocked: location.mocked === true });
}

/** `getCurrentPositionAsync` não tem prazo próprio — sem isto, GPS fraco travaria "Ficar online" para sempre. */
function withTimeout<T>(promise: Promise<T>): Promise<T> {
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

async function permission(): Promise<DriverLocationPermission> {
  const response = await Location.getForegroundPermissionsAsync();
  if (response.status === Location.PermissionStatus.GRANTED) return 'granted';
  if (response.status === Location.PermissionStatus.DENIED) return response.canAskAgain ? 'prompt' : 'denied';
  return 'prompt';
}

async function currentPosition(): Promise<DriverPositionResult> {
  const request = await Location.requestForegroundPermissionsAsync();
  if (request.status !== Location.PermissionStatus.GRANTED) return { ok: false, reason: 'denied' };

  const servicesEnabled = await Location.hasServicesEnabledAsync();
  if (!servicesEnabled) return { ok: false, reason: 'services_disabled' };

  try {
    await offerBetterAccuracy(); // fora do prazo da leitura: a pessoa pode demorar a responder
    const location = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }));
    return { ok: true, fix: toFix(location) };
  } catch (error) {
    if (error === TIMEOUT_SENTINEL) return { ok: false, reason: 'timeout' };
    return { ok: false, reason: 'position_unavailable' };
  }
}

/** Intervalo ATUAL da tarefa registrada — `null` se a captura está desligada. Guarda só deste módulo. */
let runningIntervalMs: number | null = null;

/** A tarefa entrega LOTES de fixes (`defineTask`'s `data.locations`); a porta entrega um de cada vez. */
function forwardEachFix(onFix: DriverLocationTrackingOptions['onFix']): (fixes: readonly DriverPositionFix[]) => Promise<void> {
  return async (fixes) => void (await Promise.all(fixes.map(onFix)));
}

async function nativeStopTracking(): Promise<void> {
  setDriverLocationTaskListener(null);
  runningIntervalMs = null;
  const started = await TaskManager.isTaskRegisteredAsync(DRIVER_LOCATION_TASK_NAME).catch(() => false);
  if (!started) return;
  await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK_NAME).catch(() => undefined);
}

async function nativeStartTracking(options: DriverLocationTrackingOptions): Promise<DriverTrackingStartResult> {
  if (runningIntervalMs === options.intervalMs) {
    // Já rodando neste intervalo (ex.: religou sem trocar de fase) — só troca quem recebe os fixes.
    setDriverLocationTaskListener(forwardEachFix(options.onFix));
    return { ok: true };
  }
  await nativeStopTracking(); // troca de intervalo = reiniciar a tarefa nativa (nunca dois registros ao mesmo tempo).
  setDriverLocationTaskListener(forwardEachFix(options.onFix));
  try {
    await Location.startLocationUpdatesAsync(DRIVER_LOCATION_TASK_NAME, {
      accuracy: Location.Accuracy.High,
      timeInterval: options.intervalMs,
      distanceInterval: 0,
      foregroundService: {
        notificationTitle: 'VuumBora Motorista',
        notificationBody: 'Você está online. Sua localização está em uso para receber e fazer corridas.',
      },
    });
    runningIntervalMs = options.intervalMs;
    return { ok: true };
  } catch (error) {
    setDriverLocationTaskListener(null);
    if (__DEV__) {
      // eslint-disable-next-line no-console -- observabilidade de dev; nunca o conteúdo do fix.
      console.warn('[driver] não foi possível iniciar a captura contínua de posição', error instanceof Error ? error.message : error);
    }
    return { ok: false, reason: 'unavailable' };
  }
}

/** Serializa `startTracking`/`stopTracking` — ver `createTrackingQueue` (`driverLocationPort.types.ts`). */
const enqueueTracking = createTrackingQueue();
const startTracking = (options: DriverLocationTrackingOptions) => enqueueTracking(() => nativeStartTracking(options));
const stopTracking = () => enqueueTracking(nativeStopTracking);

export const driverLocationPort: DriverLocationPort = { permission, currentPosition, startTracking, stopTracking };
