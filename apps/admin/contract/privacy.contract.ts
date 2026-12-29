/**
 * Guarda de contrato da fila LGPD (L0): o ESPELHO do painel (`src/api/privacyTypes.ts` e a porta de
 * `src/api/privacy.ts`) tem de ser IGUAL ao contrato do pacote (`@vuumbora/api-client/admin`). Mesmo
 * molde de `documentReview.contract.ts` — ver o cabeçalho dele para o que isto garante e não garante.
 *
 * Só tipos, compilado pelo `npm run typecheck` do admin (`tsconfig.contract.json`). NÃO entra no bundle.
 *
 * **Uma divergência CONHECIDA e NÃO corrigida aqui**: o pacote usa `CursorPage<T>` com `nextCursor?:
 * string` (campo AUSENTE = não há mais), e o espelho local usa `nextCursor: string | null` (sempre
 * presente, `null` = não há mais) — mesmo padrão de `FareTableListResult`/`PlatformFeeListResult`
 * (`fareTypes.ts`/`platformFeeTypes.ts`), não um descuido isolado desta fatia. Funciona na prática porque
 * `parsePrivacyRequestQueueResponse` normaliza `undefined` E `null` para `null` — mas os TIPOS não são
 * iguais, por isso o campo fica de fora da checagem estrita abaixo (ver `Assert` logo após o aviso).
 */
import type * as Pkg from '@vuumbora/api-client/admin';
import type * as Panel from '../src/api/privacyTypes';
import type { PrivacyPort as PanelPort } from '../src/api/privacy';

type Equals<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

type PkgPort = Pkg.AdminPrivacyPort;
/** O `data` do caminho feliz (os dois `Result` diferem só no lado do erro, que é de cada um). */
type DataOf<F> = F extends (...args: never[]) => Promise<infer R> ? (R extends { readonly ok: true; readonly data: infer D } ? D : never) : never;

/** `queue()` sem `nextCursor` — ver o aviso de divergência no topo do arquivo. */
type WithoutNextCursor<T> = Omit<T, 'nextCursor'>;

export type PrivacyContractChecks = [
  // Tipos de dado, um a um.
  Assert<Equals<Panel.PrivacyRequestType, Pkg.PrivacyRequestType>>,
  Assert<Equals<Panel.PrivacyRequestStatus, Pkg.PrivacyRequestStatus>>,
  Assert<Equals<Panel.PrivacyRequestDueStatus, Pkg.PrivacyRequestDueStatus>>,
  Assert<Equals<Panel.PrivacyRequestQueueInput, Pkg.PrivacyRequestQueueInput>>,
  Assert<Equals<Panel.PrivacyRequestQueueItem, Pkg.PrivacyRequestQueueItem>>,
  Assert<Equals<Panel.CreatePrivacyRequestInput, Pkg.CreatePrivacyRequestInput>>,
  Assert<Equals<Panel.PrivacyRequestEvent, Pkg.PrivacyRequestEvent>>,
  Assert<Equals<Panel.PrivacyRequestDetail, Pkg.PrivacyRequestDetail>>,
  // Fila paginada — item a item, SEM o `nextCursor` (divergência conhecida, ver topo do arquivo).
  Assert<Equals<WithoutNextCursor<Panel.PrivacyRequestQueueResult>, WithoutNextCursor<DataOf<PkgPort['queue']>>>>,
  // A porta: mesmos métodos, mesmos parâmetros, mesmo `data` de volta.
  Assert<Equals<keyof PanelPort, keyof PkgPort>>,
  Assert<Equals<Parameters<PanelPort['queue']>, Parameters<PkgPort['queue']>>>,
  Assert<Equals<Parameters<PanelPort['create']>, Parameters<PkgPort['create']>>>,
  Assert<Equals<Parameters<PanelPort['request']>, Parameters<PkgPort['request']>>>,
  Assert<Equals<Parameters<PanelPort['linkRiskCase']>, Parameters<PkgPort['linkRiskCase']>>>,
  Assert<Equals<DataOf<PanelPort['linkRiskCase']>, DataOf<PkgPort['linkRiskCase']>>>,
  Assert<Equals<DataOf<PanelPort['create']>, DataOf<PkgPort['create']>>>,
  Assert<Equals<DataOf<PanelPort['request']>, DataOf<PkgPort['request']>>>,
  // Papel: o mesmo vocabulário dos dois lados.
  Assert<Equals<import('../src/api/types').AdminRole, Pkg.AdminRole>>,
];
