/**
 * Contrato de MODO da corrida do motorista (M5, fatia C10) — mesmo contrato de
 * `apps/passenger/src/ride/mode.ts` (C9): `{mode:'mock'}` ou `{mode:'http', baseUrl,
 * allowInsecureHttp?}`.
 *
 * **Divergência deliberada do padrão (registrar ao fechar a fatia):** no passageiro, a escolha é
 * por TROCA DE MÓDULO em `metro.config.js` (o resolver intercepta `./mode` e aponta para
 * `./mode.mock`/`./mode.http` em tempo de build — ver o porquê no JSDoc de
 * `../identity/mode.ts`). Esta fatia (C10) foi delegada com `apps/driver/metro.config.js` FORA da
 * zona (só quem mexe em build/deploy toca nele) — sem o par `RIDE_MODULE_SPECIFIER`/
 * `resolveRideModeTarget`/`assertRideModeIsHttp` espelhando o que `apps/passenger/metro.config.js`
 * já tem (o comentário lá diz "idêntico em passenger e driver — mexeu aqui mexa lá"; o par de
 * identidade já foi espelhado, o de corrida não), não há como interceptar `./mode` aqui.
 *
 * Por isso este arquivo decide o modo em TEMPO DE EXECUÇÃO (`rideModeConfig` abaixo), não é um stub
 * que lança. Efeito prático: o ramo `mock` (`rideSimulator`-equivalente, aqui só os tipos do mock)
 * continua no bundle de build release (sem o bônus de tree-shaking do resolver) — mas a GARANTIA de
 * segurança é a MESMA: `!__DEV__` (preview/production, nunca um build de loja) cai em `http` sem
 * excecão, igual ao `assertRideModeIsHttp` faria. Quando alguém espelhar o par em
 * `apps/driver/metro.config.js`, basta apontar `./mode` para `./mode.mock`/`./mode.http` — este
 * arquivo, `mode.mock.ts` e `mode.http.ts` não precisam mudar (o resolver passaria a resolvê-los
 * direto, sem passar por aqui).
 */
import { rideModeConfig as httpRideModeConfig } from './mode.http';
import { rideModeConfig as mockRideModeConfig } from './mode.mock';

export type RideModeConfig =
  | { readonly mode: 'http'; readonly baseUrl: string; readonly allowInsecureHttp?: boolean }
  | { readonly mode: 'mock' };

/**
 * Força `http` em DESENVOLVIMENTO sem precisar de `metro.config.js` — lida em tempo de EXECUÇÃO
 * (precisa do prefixo `EXPO_PUBLIC_`, único jeito de chegar ao bundle sem o resolver; ver o
 * contraste com `VUUMBORA_RIDE`, do passageiro, que só o `metro.config.js` lê). `!__DEV__` abaixo
 * IGNORA esta variável por construção — preview/production nunca a leem, então ela nunca pode virar
 * um jeito de uma build de loja escapar para o mock.
 */
function forcedHttpInDevelopment(): boolean {
  return process.env['EXPO_PUBLIC_DRIVER_RIDE_MODE'] === 'http';
}

export function rideModeConfig(): RideModeConfig {
  if (!__DEV__) return httpRideModeConfig(); // preview/production: sempre http, sem escape.
  return forcedHttpInDevelopment() ? httpRideModeConfig() : mockRideModeConfig();
}
