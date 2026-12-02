/**
 * Contrato de MODO da corrida (M5, fatia C9) + stub que o bundler NUNCA deveria realmente carregar.
 *
 * `passengerRideClient.ts` importa `./mode`, mas o `metro.config.js` deste app intercepta esse pedido
 * específico (`resolver.resolveRequest`) e o REDIRECIONA, em tempo de build, para `./mode.mock` ou
 * `./mode.http` — nunca os dois. Mesmo desenho de `../identity/mode.ts` (F02/B4): a escolha depende do
 * perfil do ambiente REAL (`VUUMBORA_BUILD_PROFILE`/`NODE_ENV`), e em `development` pode ser forçada com
 * `VUUMBORA_RIDE=http` (variável do ambiente real, nunca de `.env`) para testar contra uma API local.
 *
 * Por que a troca é de MÓDULO, e não um `if (mode === 'mock')` dentro de um arquivo só: ver o JSDoc de
 * `../identity/mode.ts` — um `if` assim deixaria o código das DUAS pernas (incluindo `rideSimulator.ts`'s
 * passos agendados do mock) no bundle de produção, porque `ride.mode` só se resolve em runtime.
 *
 * Este arquivo (`mode.ts`) existe só para o TypeScript e o editor terem o que resolver estaticamente — o
 * Metro NUNCA deveria realmente bundlar o corpo abaixo. Se a função rodar de verdade, o resolver do
 * `metro.config.js` não interceptou o pedido (bug de configuração) ou alguém importou este arquivo direto
 * em vez de `./mode`.
 */
export type RideModeConfig =
  | { readonly mode: 'http'; readonly baseUrl: string; readonly allowInsecureHttp?: boolean }
  | { readonly mode: 'mock' };

export function rideModeConfig(): RideModeConfig {
  throw new Error(
    'src/ride/mode.ts foi carregado diretamente — o metro.config.js deveria ter redirecionado "./mode" ' +
      'para "./mode.http" ou "./mode.mock" antes de chegar aqui. Confira `resolveRideModeTarget` e o ' +
      '`resolver.resolveRequest` do metro.config.js deste app.',
  );
}
