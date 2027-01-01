/**
 * Web: a API de localização do navegador. `permissions.query` diz o estado sem perguntar (nem todo navegador o tem:
 * sem ele, tratamos como `prompt`, e a pré-permissão da P03 explica antes de o navegador perguntar).
 *
 * Tipos do navegador declarados à mão (mínimos): o app compila sem a `lib` DOM, e puxá-la para um arquivo a puxa para o
 * programa inteiro (mesma lição do `documentPicker.web.ts` do motorista).
 */
import type { LocationFix, LocationPermission, LocationPort } from './locationPort.types';

/** Prazo da leitura: além disso, a P03 mostra "Não achamos sua localização" com "Tentar de novo". */
const POSITION_TIMEOUT_MS = 10_000;
/**
 * A leitura AUTOMÁTICA (abrir a P03/P04) aceita uma posição de até 1 min. Quem pede de propósito ("Centralizar no meu
 * local", "Tentar de novo") recebe leitura nova (`fresh`, idade 0) — achado da Íris na G6: o botão devolvia a posição
 * antiga por até 60 s.
 */
const POSITION_MAX_AGE_MS = 60_000;

/** `GeolocationPositionError.code`: 1 = negada, 2 = indisponível, 3 = prazo. */
const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

interface BrowserPosition {
  readonly coords: { readonly latitude: number; readonly longitude: number; readonly accuracy: number };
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

async function permission(): Promise<LocationPermission> {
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

function currentPosition(options?: { readonly fresh?: boolean }): Promise<LocationFix> {
  const api = browserNavigator()?.geolocation;
  if (!api) return Promise.resolve({ ok: false, reason: 'unavailable' });
  return new Promise((resolve) => {
    api.getCurrentPosition(
      (position) =>
        resolve({
          ok: true,
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          ...(Number.isFinite(position.coords.accuracy) ? { accuracyM: Math.round(position.coords.accuracy) } : {}),
        }),
      (error) => {
        if (error.code === PERMISSION_DENIED) resolve({ ok: false, reason: 'denied' });
        else if (error.code === TIMEOUT) resolve({ ok: false, reason: 'timeout' });
        else resolve({ ok: false, reason: 'position_unavailable' });
      },
      { enableHighAccuracy: true, timeout: POSITION_TIMEOUT_MS, maximumAge: options?.fresh ? 0 : POSITION_MAX_AGE_MS },
    );
  });
}

async function lastKnownPosition(): Promise<{ readonly lat: number; readonly lng: number } | null> {
  if ((await permission()) !== 'granted') return null;
  const fix = await currentPosition();
  return fix.ok ? { lat: fix.lat, lng: fix.lng } : null;
}

export const locationPort: LocationPort = { permission, currentPosition, lastKnownPosition };
