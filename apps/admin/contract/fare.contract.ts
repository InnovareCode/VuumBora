/**
 * Guarda de contrato de Tarifa (G5): checa os TIPOS DE DADO do espelho do painel (`src/api/fareTypes.ts`)
 * contra o pacote (`@vuumbora/api-client/admin`). Só tipos, compilado pelo `npm run typecheck` do admin.
 *
 * **NÃO é uma guarda de PORTA, ao contrário de `documentReview.contract.ts`/`privacy.contract.ts` — a
 * porta diverge hoje, de propósito histórico, e checar `keyof`/`Parameters` aqui quebraria o build por
 * três motivos conhecidos (reportados no handoff, não corrigidos aqui):**
 *   1. Método renomeado: local `publish(input, idempotencyKey)` × pacote `createFareTable(draft,
 *      idempotencyKey)` — `PublishFareTableInput` embrulha `{draft, stepUp}`; o pacote hoje já tem
 *      `stepUp` DENTRO do próprio `FareTableDraft` (não existia quando o espelho local foi escrito).
 *   2. O pacote ganhou `serviceAreas()` depois do espelho local — não existe tela/rota para isso ainda.
 *   3. `FareTableListResult.nextCursor` é `string | null` (sempre presente) no painel × `CursorPage<T>`
 *      do pacote usa `nextCursor?: string` (ausente = fim) — mesmo padrão em `PlatformFeeListResult`
 *      (ver `platform-fee.contract.ts`) e na fila LGPD (`privacy.contract.ts`), por isso fica de fora da
 *      checagem abaixo.
 */
import type * as Pkg from '@vuumbora/api-client/admin';
import type * as Panel from '../src/api/fareTypes';

type Equals<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

export type FareContractChecks = [
  Assert<Equals<Panel.CategoryFareRates, Pkg.CategoryFareRates>>,
  Assert<Equals<Panel.FareSimulationRoute, Pkg.FareSimulationRoute>>,
  Assert<Equals<Panel.FareSimulationRow, Pkg.FareSimulationRow>>,
  Assert<Equals<Panel.FareSimulationResult, Pkg.FareSimulationResult>>,
  // `FareTableVersion`: igual campo a campo, exceto o que a versão do pacote hoje NÃO tem (`stepUp`
  // nasce em `FareTableDraft`, não em `FareTableVersion` — aqui as duas formas já são iguais).
  Assert<Equals<Panel.FareTableVersion, Pkg.FareTableVersion>>,
  // Papel: o mesmo vocabulário dos dois lados.
  Assert<Equals<import('../src/api/types').AdminRole, Pkg.AdminRole>>,
];
