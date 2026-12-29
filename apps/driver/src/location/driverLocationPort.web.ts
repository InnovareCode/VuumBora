/**
 * Web: só a prévia de desenvolvimento (`web: {bundler:'metro'}` do `app.config.ts`, pedido do dono para
 * screenshot/preview) — a entrega real é Android/iOS (`docs/plano-m5.md` §5). API do navegador
 * (`navigator.geolocation`), SEM serviço de primeiro plano (não existe no navegador).
 *
 * A captura contínua é um `setInterval` chamando `getCurrentPosition` de novo a cada intervalo — não o
 * `watchPosition` do navegador (que dispara por MUDANÇA de posição, não por tempo, e não daria para trocar
 * de 10 s para 5 s de forma previsível para a ferramenta de qualidade-tela fotografar).
 *
 * Tipos do navegador declarados à mão (mínimos, mesma lição do `locationPort.web.ts` do passageiro): o app
 * compila sem a `lib` DOM.
 */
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

const POSITION_TIMEOUT_MS = 10_000;

/** `GeolocationPositionError.code`: 1 = negada, 2 = indisponível, 3 = prazo. */
const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

interface BrowserPosition {
  readonly coords: {
    readonly latitude: number;
    readonly longitude: number;
    readonly accuracy: number;
    readonly heading: number | null;
    readonly speed: number | null;
  };
  readonly timestamp: number;
}

interface BrowserGeolocation {
  getCurrentPosition(
    success: (position: BrowserPosition) => void,
    failure: (error: { readonly code: number }) => void,
    options: { readonly enableHighAccuracy: boolean; readonly timeout: number; readonly maximumAge: number },
  ): void;
}

interface BrowserNavigator {
  readonly geolocation?: BrowserGeolocation;
  readonly permissions?: { query(descriptor: { readonly name: 'geolocation' }): Promise<{ readonly state: string }> };
}

function browserNavigator(): BrowserNavigator | undefined {
  return (globalThis as { navigator?: BrowserNavigator }).navigator;
}

function toFix(position: BrowserPosition): DriverPositionFix {
  const { latitude, longitude, accuracy, heading, speed } = position.coords;
  return toDriverPositionFix({ latitude, longitude, heading, speed, accuracy, timestampMs: position.timestamp, mocked: false });
}

async function permission(): Promise<DriverLocationPermission> {
  const nav = browserNavigator();
  if (!nav?.geolocation) return 'unavailable';
  if (!nav.permissions) return 'prompt';
  try {
    const status = await nav.permissions.query({ name: 'geolocation' });
    if (status.state === 'granted') return 'granted';
    if (status.state === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'prompt';
  }
}

function readPosition(): Promise<DriverPositionResult> {
  const api = browserNavigator()?.geolocation;
  if (!api) return Promise.resolve({ ok: false, reason: 'unavailable' });
  return new Promise((resolve) => {
    api.getCurrentPosition(
      (position) => resolve({ ok: true, fix: toFix(position) }),
      (error) => {
        if (error.code === PERMISSION_DENIED) resolve({ ok: false, reason: 'denied' });
        else if (error.code === TIMEOUT) resolve({ ok: false, reason: 'timeout' });
        else resolve({ ok: false, reason: 'position_unavailable' });
      },
      { enableHighAccuracy: true, timeout: POSITION_TIMEOUT_MS, maximumAge: 0 },
    );
  });
}

function currentPosition(): Promise<DriverPositionResult> {
  return readPosition();
}

let timer: ReturnType<typeof setInterval> | null = null;

async function nativeStopTracking(): Promise<void> {
  if (timer) clearInterval(timer);
  timer = null;
}

async function nativeStartTracking(options: DriverLocationTrackingOptions): Promise<DriverTrackingStartResult> {
  await nativeStopTracking();
  if (!browserNavigator()?.geolocation) return { ok: false, reason: 'unavailable' };
  timer = setInterval(() => {
    void readPosition().then((result) => {
      if (result.ok) options.onFix(result.fix);
    });
  }, options.intervalMs);
  return { ok: true };
}

/** Serializa `startTracking`/`stopTracking` — ver `createTrackingQueue` (`driverLocationPort.types.ts`). */
const enqueueTracking = createTrackingQueue();
const startTracking = (options: DriverLocationTrackingOptions) => enqueueTracking(() => nativeStartTracking(options));
const stopTracking = () => enqueueTracking(nativeStopTracking);

export const driverLocationPort: DriverLocationPort = { permission, currentPosition, startTracking, stopTracking };
