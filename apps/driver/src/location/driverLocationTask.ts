/**
 * Tarefa NATIVA de localização do motorista (F06) — definida no escopo do MÓDULO, exigência do
 * `expo-task-manager`: a tarefa precisa existir ANTES de qualquer execução em segundo plano (o app
 * carrega este módulo cedo, via `driverRideClient.ts` → `app/_layout.tsx`). Importado só por
 * `driverLocationPort.ts` (NUNCA pela versão `.web`, que não usa `expo-location`/`expo-task-manager`).
 *
 * Quem recebe os fixes é um callback injetado por `setDriverLocationTaskListener` — este arquivo NUNCA
 * importa `driverRideClient.ts` de volta (ciclo de import; mesma correção de
 * `feedback_quebrar_ciclo_import_por_callback`, memória da Lyra).
 *
 * Nunca loga o CONTEÚDO de um fix (dado pessoal, §5 do plano) — só a mensagem de erro da própria tarefa.
 */
import * as TaskManager from 'expo-task-manager';
import type { LocationObject } from 'expo-location';
import type { DriverPositionFix } from './driverLocationPort.types';

export const DRIVER_LOCATION_TASK_NAME = 'vuumbora-driver-location-task';

type DriverLocationTaskListener = (fixes: readonly DriverPositionFix[]) => void | Promise<void>;

let listener: DriverLocationTaskListener | null = null;

/** `driverLocationPort.ts` chama isto ao ligar/desligar a captura. */
export function setDriverLocationTaskListener(next: DriverLocationTaskListener | null): void {
  listener = next;
}

function toFix(location: LocationObject): DriverPositionFix {
  const { latitude, longitude, heading, speed, accuracy } = location.coords;
  return {
    point: { latitude, longitude },
    ...(heading !== null && Number.isFinite(heading) ? { heading } : {}),
    ...(speed !== null && Number.isFinite(speed) ? { speedMps: speed } : {}),
    ...(accuracy !== null && Number.isFinite(accuracy) ? { accuracyM: Math.round(accuracy) } : {}),
    at: new Date(location.timestamp).toISOString(),
    mocked: location.mocked === true,
  };
}

TaskManager.defineTask<{ readonly locations?: readonly LocationObject[] }>(DRIVER_LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    if (__DEV__) {
      // eslint-disable-next-line no-console -- observabilidade de dev; nunca o conteúdo do fix.
      console.warn('[driver] tarefa de localização falhou', error.message);
    }
    return;
  }
  const locations = data?.locations ?? [];
  // Espera o envio: com o app fechado, o Android só mantém o JavaScript andando enquanto esta tarefa não termina.
  if (locations.length > 0 && listener) await listener(locations.map(toFix));
});
