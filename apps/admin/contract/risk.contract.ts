/**
 * Guarda de contrato dos casos do antifraude (A2+A3): o ESPELHO do painel (`src/api/riskTypes.ts` e a
 * porta de `src/api/risk.ts`) tem de ser IGUAL ao contrato do pacote (`@vuumbora/api-client/admin`).
 * Mesmo molde de `privacy.contract.ts` — ver o cabeçalho dele para o que isto garante e não garante.
 *
 * Só tipos, compilado pelo `npm run typecheck` do admin (`tsconfig.contract.json`). NÃO entra no bundle.
 *
 * **Uma divergência CONHECIDA e NÃO corrigida aqui**: o pacote usa `CursorPage<T>` com `nextCursor?:
 * string` (campo AUSENTE = não há mais) em `cases()`, e o espelho local usa `RiskCaseQueueResult` com
 * `nextCursor: string | null` (sempre presente) — mesmo padrão de `PrivacyRequestQueueResult`
 * (`privacy.contract.ts`)/`FareTableListResult`. O campo fica de fora da checagem estrita (ver
 * `WithoutNextCursor`).
 *
 * **Segunda divergência CONHECIDA**: `case_already_open` (abrir caso à mão) traz `caseId` do caso
 * existente no corpo do erro do SERVIDOR, mas o `ApiError` deste painel (`src/api/result.ts`) não tem
 * esse campo — o mapeamento genérico de 409 do cliente HTTP (`client.ts#mapStatusToError`) não carrega
 * campos extras do corpo além de `reason`. Isto é sobre o lado do ERRO (fora de `Result<T>`, que só
 * carrega o `data` do caminho feliz) — não há tipo aqui para comparar essa lacuna.
 *
 * **As quatro regras entraram na checagem por NOME em 05/12/2026**: o índice do pacote
 * (`packages/api-client/src/admin/index.ts`) passou a reexportar `RiskRule`, `RiskRuleCode`,
 * `RiskRuleAction` e `RiskRulePatchInput` — era a lacuna que a fase A3 deixou, e sem ela a regra do
 * antifraude só era comparada pela forma da porta, nunca pelo nome.
 */
import type * as Pkg from '@vuumbora/api-client/admin';
import type * as Panel from '../src/api/riskTypes';
import type { RiskPort as PanelPort } from '../src/api/risk';

type Equals<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

type PkgPort = Pkg.AdminRiskPort;
/** O `data` do caminho feliz (os dois `Result` diferem só no lado do erro, que é de cada um). */
type DataOf<F> = F extends (...args: never[]) => Promise<infer R> ? (R extends { readonly ok: true; readonly data: infer D } ? D : never) : never;

/** `cases()` sem `nextCursor` — ver o primeiro aviso de divergência no topo do arquivo. */
type WithoutNextCursor<T> = Omit<T, 'nextCursor'>;

export type RiskContractChecks = [
  // Tipos de dado, um a um.
  Assert<Equals<Panel.RiskCaseStatus, Pkg.RiskCaseStatus>>,
  Assert<Equals<Panel.RiskCasePriority, Pkg.RiskCasePriority>>,
  Assert<Equals<Panel.RiskSubjectKind, Pkg.RiskSubjectKind>>,
  Assert<Equals<Panel.RiskCaseResolution, Pkg.RiskCaseResolution>>,
  Assert<Equals<Panel.RiskCaseQueueInput, Pkg.RiskCaseQueueInput>>,
  Assert<Equals<Panel.RiskCaseQueueItem, Pkg.RiskCaseQueueItem>>,
  Assert<Equals<Panel.RiskCaseSubject, Pkg.RiskCaseSubject>>,
  Assert<Equals<Panel.RiskCaseSignal, Pkg.RiskCaseSignal>>,
  Assert<Equals<Panel.RiskCaseHold, Pkg.RiskCaseHold>>,
  Assert<Equals<Panel.RiskCaseDetail, Pkg.RiskCaseDetail>>,
  Assert<Equals<Panel.ResolveRiskCaseInput, Pkg.ResolveRiskCaseInput>>,
  Assert<Equals<Panel.ResolveRiskCaseResult, Pkg.ResolveRiskCaseResult>>,
  Assert<Equals<Panel.OpenRiskCaseInput, Pkg.OpenRiskCaseInput>>,
  Assert<Equals<Panel.OpenRiskCaseResult, Pkg.OpenRiskCaseResult>>,
  Assert<Equals<Panel.AssignRiskCaseResult, Pkg.AssignRiskCaseResult>>,
  Assert<Equals<Panel.ReleaseRiskHoldInput, Pkg.ReleaseRiskHoldInput>>,
  Assert<Equals<Panel.ReleaseRiskHoldResult, Pkg.ReleaseRiskHoldResult>>,
  Assert<Equals<Panel.RiskRuleCode, Pkg.RiskRuleCode>>,
  Assert<Equals<Panel.RiskRuleAction, Pkg.RiskRuleAction>>,
  Assert<Equals<Panel.RiskRule, Pkg.RiskRule>>,
  Assert<Equals<Panel.RiskRulePatchInput, Pkg.RiskRulePatchInput>>,
  // Fila paginada — item a item, SEM o `nextCursor` (divergência conhecida, ver topo do arquivo).
  Assert<Equals<WithoutNextCursor<Panel.RiskCaseQueueResult>, WithoutNextCursor<DataOf<PkgPort['cases']>>>>,
  // A porta: mesmos métodos, mesmos parâmetros, mesmo `data` de volta — um a um.
  Assert<Equals<keyof PanelPort, keyof PkgPort>>,
  Assert<Equals<Parameters<PanelPort['caseDetail']>, Parameters<PkgPort['caseDetail']>>>,
  Assert<Equals<Parameters<PanelPort['openCase']>, Parameters<PkgPort['openCase']>>>,
  Assert<Equals<Parameters<PanelPort['assignCase']>, Parameters<PkgPort['assignCase']>>>,
  Assert<Equals<Parameters<PanelPort['resolveCase']>, Parameters<PkgPort['resolveCase']>>>,
  Assert<Equals<Parameters<PanelPort['releaseHold']>, Parameters<PkgPort['releaseHold']>>>,
  Assert<Equals<Parameters<PanelPort['rules']>, Parameters<PkgPort['rules']>>>,
  Assert<Equals<Parameters<PanelPort['updateRule']>, Parameters<PkgPort['updateRule']>>>,
  Assert<Equals<DataOf<PanelPort['caseDetail']>, DataOf<PkgPort['caseDetail']>>>,
  Assert<Equals<DataOf<PanelPort['openCase']>, DataOf<PkgPort['openCase']>>>,
  Assert<Equals<DataOf<PanelPort['assignCase']>, DataOf<PkgPort['assignCase']>>>,
  Assert<Equals<DataOf<PanelPort['resolveCase']>, DataOf<PkgPort['resolveCase']>>>,
  Assert<Equals<DataOf<PanelPort['releaseHold']>, DataOf<PkgPort['releaseHold']>>>,
  Assert<Equals<DataOf<PanelPort['rules']>, DataOf<PkgPort['rules']>>>,
  Assert<Equals<DataOf<PanelPort['updateRule']>, DataOf<PkgPort['updateRule']>>>,
  // Papel: o mesmo vocabulário dos dois lados.
  Assert<Equals<import('../src/api/types').AdminRole, Pkg.AdminRole>>,
];
