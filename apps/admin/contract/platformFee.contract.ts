/**
 * Guarda de contrato de Comissão/Taxa de cancelamento (F4): checa os TIPOS DE DADO do espelho do painel
 * (`src/api/platformFeeTypes.ts`) contra o pacote (`@vuumbora/api-client/admin`). Só tipos, compilado
 * pelo `npm run typecheck` do admin.
 *
 * **NÃO é uma guarda de PORTA (mesmo motivo de `fare.contract.ts`)**: método renomeado — local
 * `publish(input, idempotencyKey)` × pacote `createFeeTable(draft, idempotencyKey)`, e a porta local se
 * chama `platformFees()` enquanto a do pacote se chama `feeTables()`. `PlatformFeeListResult.nextCursor`
 * também diverge do `CursorPage<T>` do pacote pelo mesmo motivo de `fare.contract.ts`/`privacy.contract.ts`
 * (`string | null` sempre presente × `string` opcional) — por isso fica de fora da checagem abaixo.
 */
import type * as Pkg from '@vuumbora/api-client/admin';
import type * as Panel from '../src/api/platformFeeTypes';

type Equals<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

export type PlatformFeeContractChecks = [
  Assert<Equals<Panel.PlatformFeeRates, Pkg.PlatformFeeRates>>,
  Assert<Equals<Panel.PlatformFeeVersion, Pkg.PlatformFeeVersion>>,
  // Papel: o mesmo vocabulário dos dois lados.
  Assert<Equals<import('../src/api/types').AdminRole, Pkg.AdminRole>>,
];
