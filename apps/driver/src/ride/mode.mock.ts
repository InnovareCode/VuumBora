/**
 * Modo `mock` da corrida do motorista (M5, fatia C10) — padrão de `development`, sem API nem banco
 * de pé. Espelho de `apps/passenger/src/ride/mode.mock.ts`; ver `./mode.ts` para o porquê deste
 * arquivo ser lido por uma decisão em tempo de execução aqui, e não pelo resolver do
 * `metro.config.js` (como no passageiro).
 */
import type { RideModeConfig } from './mode';

export function rideModeConfig(): RideModeConfig {
  return { mode: 'mock' };
}
