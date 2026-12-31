/**
 * Porta da posição CONTÍNUA do motorista (F06, `docs/plano-m5.md` §5). Duas implementações, escolhidas
 * pelo Metro pela extensão de plataforma — mesmo padrão do `locationPort` do passageiro
 * (`apps/passenger/src/location/`):
 *
 * - `driverLocationPort.ts` (iOS/Android): `expo-location` + `expo-task-manager`, com serviço em
 *   PRIMEIRO PLANO no Android (`driverLocationTask.ts` registra a tarefa — ver o porquê de não exigir
 *   `ACCESS_BACKGROUND_LOCATION` no JSDoc daquele arquivo e no `app.config.ts`).
 * - `driverLocationPort.web.ts`: só a prévia de desenvolvimento (`web: {bundler:'metro'}` do
 *   `app.config.ts`) — API do navegador, sem serviço nenhum (não existe no navegador). A entrega real é
 *   Android/iOS; o web nunca é o alvo (`docs/plano-m5.md` §5).
 *
 * `DriverPositionFix` é o MESMO formato do `LocationFix` do contrato (`@vuumbora/api-client/driver`) —
 * reaproveitado, não duplicado: o que a porta lê é exatamente o que `LocationSender.enqueue` espera.
 */
import type { LocationFix } from '@vuumbora/api-client/driver';

export type DriverPositionFix = LocationFix;

export type DriverLocationPermission = 'granted' | 'prompt' | 'denied' | 'unavailable';

/** Por que uma leitura (`currentPosition`) ou o início da captura (`startTracking`) falhou. */
export type DriverPositionFailureReason = 'denied' | 'services_disabled' | 'timeout' | 'position_unavailable' | 'unavailable';

export type DriverPositionResult = { readonly ok: true; readonly fix: DriverPositionFix } | { readonly ok: false; readonly reason: DriverPositionFailureReason };

export interface DriverLocationTrackingOptions {
  /** 10 s online sem corrida, 5 s em corrida (§5) — quem decide o valor é `driverRideClient.ts`. */
  readonly intervalMs: number;
  /** Cada fix novo da captura contínua. Nunca loga nem grava o conteúdo (dado pessoal, §5). */
  readonly onFix: (fix: DriverPositionFix) => void | Promise<void>;
}

export type DriverTrackingStartResult = { readonly ok: true } | { readonly ok: false; readonly reason: 'unavailable' };

export interface DriverLocationPort {
  /** Estado da permissão SEM perguntar nada ao sistema (mesma regra do `locationPort` do passageiro). */
  permission(): Promise<DriverLocationPermission>;
  /** Leitura ÚNICA e fresca — pede permissão se preciso. Usada para o ponto do 1º `setAvailability(true)`. */
  currentPosition(): Promise<DriverPositionResult>;
  /**
   * Liga (ou troca o intervalo d)a captura CONTÍNUA. Chamar de novo com outro `intervalMs` reinicia a
   * tarefa nativa — nunca dois registros ao mesmo tempo. Chamar com o MESMO `intervalMs` só troca quem
   * recebe os fixes (`onFix`), sem reiniciar o serviço nativo.
   */
  startTracking(options: DriverLocationTrackingOptions): Promise<DriverTrackingStartResult>;
  /** Desliga a captura e o serviço em primeiro plano (Android). Inofensivo se já estava desligada. */
  stopTracking(): Promise<void>;
}

/** Amostra crua de posição, no formato comum entre `expo-location` e `navigator.geolocation` (cada porta extrai
 * os campos do seu SDK para esta forma antes de chamar `toDriverPositionFix`). */
export interface RawPositionSample {
  readonly latitude: number;
  readonly longitude: number;
  /** `null`/ausente = desconhecido. Alguns SDKs usam `-1` como sentinela de "desconhecido" em vez de `null`
   * (iOS/Android e alguns navegadores) — `toDriverPositionFix` trata os dois casos do mesmo jeito. */
  readonly heading: number | null;
  readonly speed: number | null;
  readonly accuracy: number | null;
  readonly timestampMs: number;
  readonly mocked: boolean;
}

/** `null`/não-finito/negativo (sentinela de "desconhecido" em várias plataformas, ex. heading/speed `-1`) vira
 * campo AUSENTE — nunca um número negativo real: o servidor recusa o LOTE INTEIRO com um valor assim (achado
 * real, rodada 2 do F06). */
function withoutSentinel(value: number | null): number | undefined {
  return value !== null && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Único lugar que monta um `DriverPositionFix` a partir de uma leitura crua — usado pelos dois SDKs
 * (`driverLocationPort.ts` e `.web.ts`), para não duplicar a regra de sentinela acima em cada um. */
export function toDriverPositionFix(sample: RawPositionSample): DriverPositionFix {
  const heading = withoutSentinel(sample.heading);
  const speed = withoutSentinel(sample.speed);
  const accuracy = withoutSentinel(sample.accuracy);
  return {
    point: { latitude: sample.latitude, longitude: sample.longitude },
    ...(heading !== undefined ? { heading } : {}),
    ...(speed !== undefined ? { speedMps: speed } : {}),
    ...(accuracy !== undefined ? { accuracyM: Math.round(accuracy) } : {}),
    at: new Date(sample.timestampMs).toISOString(),
    mocked: sample.mocked,
  };
}

/**
 * Serializa `start`/`stop` de uma captura contínua: toda chamada espera a anterior terminar antes de rodar a
 * sua (mutex simples) — sem isto, um `stop()` chamado enquanto um `start()` ainda está no meio do `await`
 * nativo pode terminar ANTES dele, e o `start()` (que não sabia do `stop()`) registra a tarefa DEPOIS,
 * deixando a captura ligada mesmo depois de offline/deslogado (achado real, rodada 2 do F06). Com a fila,
 * as chamadas sempre se APLICAM na mesma ordem em que foram feitas — "a última intenção vence" por
 * construção, não por checar estado depois.
 */
export function createTrackingQueue(): <T>(work: () => Promise<T>) => Promise<T> {
  let queue: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work, work);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
