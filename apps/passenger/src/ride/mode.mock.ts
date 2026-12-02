/**
 * Modo `mock` da corrida (M5, fatia C9): o padrão de `development` — sem API nem banco de pé, com o
 * simulador local (`../sim/rideSimulator.ts`) progredindo a corrida pelos passos de sempre. A F09
 * (portão de qualidade, regressão visual) e as baterias da Íris (`?devPhase=`, `?devResume=1`) dependem
 * disto. Para testar contra uma API local de verdade em desenvolvimento, use `VUUMBORA_RIDE=http` no
 * ambiente real (nunca em `.env`).
 *
 * Este arquivo só entra no bundle quando o resolver do `metro.config.js` apontar `./mode` para cá — nunca
 * em `preview`/`production` (ver `./mode.ts` para o porquê disso ser uma troca de MÓDULO, não um `if` em
 * runtime).
 */
import type { RideModeConfig } from './mode';

export function rideModeConfig(): RideModeConfig {
  return { mode: 'mock' };
}
