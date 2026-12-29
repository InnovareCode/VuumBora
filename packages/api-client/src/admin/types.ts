/**
 * Contrato do PAINEL para o M3 (fila de documentos) e o M4 (tarifa e área), fatia K0 do
 * `docs/plano-m3-m4.md` §3. Rotas em `/v1/admin/*`, sessão de admin com CSRF (o adaptador `http`
 * cuida do cabeçalho; nenhuma porta expõe o token).
 *
 * **Papéis:** documentos = `revisor_documentos` e `dono`; `suporte`, `financeiro` e `operacao` levam
 * `403 forbidden` em TODAS as rotas de documento (antes de qualquer outra checagem, inclusive 404).
 * Tarifa e área = só `dono`.
 *
 * **Nota para o painel:** `apps/admin` hoje tem o próprio `Result`/`ApiError` (`apps/admin/src/api/result.ts`)
 * e não depende deste pacote. Estes tipos não usam DOM nem React Native: o painel pode importá-los
 * direto, ou só espelhá-los. A escolha é de quem integra (D7).
 */
import type { BoundingBox, GeoJsonPolygon, GeoPoint, ServiceArea, TripId, TripStatus } from '@vuumbora/domain';
import type { DriverDocumentStatus, VerificationStatus } from '@vuumbora/domain/driver';
import type { CursorPage, Result } from '../index';
import type { ErrorCatalog } from '../server-error';
import type { DocumentRejection, DriverAddress, DriverCnh } from '../documents/types';
import type { CancelActor } from '../trip/types';

export type { BoundingBox, GeoJsonPolygon, ServiceArea };

/** Papéis do painel (mesma lista de `ADMIN_ROLES`, `apps/api/src/domain/admin.ts`). */
export type AdminRole = 'dono' | 'operacao' | 'revisor_documentos' | 'financeiro' | 'suporte';

/** Quem revisa documento (e vê CPF, CNH e o arquivo). */
export const DOCUMENT_REVIEW_ROLES: readonly AdminRole[] = ['dono', 'revisor_documentos'];

/** Quem mexe em tarifa e área de serviço. */
export const FARE_ADMIN_ROLES: readonly AdminRole[] = ['dono'];

/**
 * Quem opera a corrida ao vivo (M5 §9/§12, fatia C0b): lista/cancela corrida, concede/revoga
 * categoria de motorista. `docs/plano-m5.md` §9 marca as rotas `[operacao]`; `dono` entra também,
 * mesmo padrão de `DOCUMENT_REVIEW_ROLES` (o papel mais alto nunca fica de fora de um papel mais
 * específico).
 */
export const ADMIN_TRIP_ROLES: readonly AdminRole[] = ['dono', 'operacao'];

/** Usabilidade (não mostrar a tela a quem não pode); quem protege de verdade é o 403 do servidor. */
export function canReviewDocuments(role: AdminRole | null | undefined): boolean {
  return !!role && DOCUMENT_REVIEW_ROLES.includes(role);
}

export function canManageFares(role: AdminRole | null | undefined): boolean {
  return !!role && FARE_ADMIN_ROLES.includes(role);
}

export function canOperateTrips(role: AdminRole | null | undefined): boolean {
  return !!role && ADMIN_TRIP_ROLES.includes(role);
}

// ------------------------------------------------------------------ documentos (D5 / D7)

/** `GET /v1/admin/document-reviews?status&cursor&limit`. */
export interface DocumentReviewQueueInput {
  /** Padrão `submitted` (a fila de trabalho). */
  readonly status?: DriverDocumentStatus;
  readonly cursor?: string;
  /** Padrão 20, teto 50. */
  readonly limit?: number;
}

/** Item da fila: mais antigo primeiro (por `submittedAt`). Nenhuma URL de arquivo aqui. */
export interface DocumentReviewQueueItem {
  readonly documentId: string;
  readonly driverId: string;
  readonly driverName: string;
  readonly typeCode: string;
  readonly typeLabel: string;
  readonly status: DriverDocumentStatus;
  /** ISO 8601. */
  readonly submittedAt: string;
  /** ISO 8601: `submittedAt` + `review_sla_hours`. */
  readonly reviewDeadline: string;
  /** Prazo vencido e ainda `submitted`: a fila destaca. */
  readonly overdue: boolean;
}

/** Documento no detalhe do motorista: metadados, nunca a URL (ela é pedida no clique, `viewUrl`). */
export interface AdminDriverDocument {
  readonly documentId: string;
  readonly typeCode: string;
  readonly typeLabel: string;
  readonly status: DriverDocumentStatus;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly submittedAt: string;
  readonly reviewedAt?: string;
  readonly expiresOn?: string;
  readonly rejection?: DocumentRejection;
  /** Nota interna do revisor. Nunca vai para o app do motorista. */
  readonly internalNote?: string;
}

/** `GET /v1/admin/drivers/:id`: dados para conferir o documento contra o cadastro. */
export interface AdminDriverDetail {
  readonly driverId: string;
  readonly fullName: string;
  readonly email: string;
  readonly applicationId: string;
  readonly status: VerificationStatus;
  /** Etapa 2 (ausente se o motorista ainda não enviou). CPF sem máscara, 11 algarismos. */
  readonly profile?: {
    readonly cpf: string;
    readonly birthDate: string;
    readonly address: DriverAddress;
    readonly cnh: DriverCnh;
  };
  readonly vehicle?: {
    readonly vehicleId: string;
    readonly plate: string;
    readonly brand: string;
    readonly model: string;
    readonly year: number;
    readonly color: string;
  };
  readonly suspension?: { readonly reason: string; readonly suspendedAt: string };
  readonly documents: readonly AdminDriverDocument[];
}

/** `POST /v1/admin/documents/:id/view-url`: grava no `audit_log` ANTES de devolver (N5). Vale ≤ 300 s. */
export interface DocumentViewUrl {
  readonly url: string;
  readonly expiresAt: string;
}

export interface ApproveDocumentInput {
  /** `AAAA-MM-DD`. Obrigatório para tipo com validade; proibido para tipo sem. Não pode ser passado. */
  readonly expiresOn?: string;
}

export interface RejectDocumentInput {
  /** Código do catálogo (`rejectionReasons()`). Fora dele: `422 unknown_reason`. */
  readonly reasonCode: string;
  /** Interna, até 1000 caracteres. */
  readonly internalNote?: string;
}

/** Resposta de aprovar/recusar. `driverStatus` mostra o efeito do N4 (o último obrigatório aprovado leva a `approved`). */
export interface DocumentDecision {
  readonly documentId: string;
  readonly status: 'approved' | 'rejected';
  readonly reviewedAt: string;
  readonly expiresOn?: string;
  readonly rejection?: DocumentRejection;
  readonly driverStatus: VerificationStatus;
}

export interface SuspendDriverInput {
  /** Motivo, 10 a 500 caracteres depois do trim (o CHECK `drivers_suspension_reason_len` da 0024 vai até 500). */
  readonly reason: string;
}

export interface DriverSuspension {
  readonly driverId: string;
  readonly status: 'suspended';
  readonly suspendedAt: string;
}

/** `POST /v1/admin/drivers/:id/reinstate` (acréscimo da D5): sair da suspensão é decisão com autor (0025). */
export interface DriverReinstatement {
  readonly driverId: string;
  readonly status: 'approved';
  readonly reinstatedAt: string;
}

/**
 * Fila e decisão de documentos. Toda rota: `403 forbidden` para papel sem acesso (primeiro de tudo).
 * Aprovar, recusar e suspender exigem `idempotencyKey` (cabeçalho `Idempotency-Key`): a MESMA chave
 * com o mesmo corpo devolve a MESMA resposta; documento já decidido por outra chamada = `409
 * invalid_transition`.
 */
export interface DocumentReviewPort {
  /** `400 invalid_body` (status, limite) · `400 invalid_cursor`. */
  queue(input?: DocumentReviewQueueInput): Promise<Result<CursorPage<DocumentReviewQueueItem>>>;
  /** `404 not_found`. */
  driver(driverId: string): Promise<Result<AdminDriverDetail>>;
  /** `404 not_found` (inclusive documento ainda não enviado). Cada chamada é uma visualização auditada. */
  viewUrl(documentId: string): Promise<Result<DocumentViewUrl>>;
  /** `404 not_found` · `409 invalid_transition` (não está `submitted`) · `422 invalid_expires_on` (`fields.expiresOn`). */
  approve(documentId: string, input: ApproveDocumentInput, idempotencyKey: string): Promise<Result<DocumentDecision>>;
  /** `404 not_found` · `409 invalid_transition` · `422 unknown_reason` (`fields.reasonCode`) · `400 invalid_body` (nota longa). */
  reject(documentId: string, input: RejectDocumentInput, idempotencyKey: string): Promise<Result<DocumentDecision>>;
  rejectionReasons(): Promise<Result<readonly DocumentRejection[]>>;
  /**
   * `404 not_found` · `400 validation_failed` (`fields.reason`) · `403 own_registration`. Suspender quem já está suspenso
   * devolve a suspensão original.
   */
  suspend(driverId: string, input: SuspendDriverInput, idempotencyKey: string): Promise<Result<DriverSuspension>>;
}

/**
 * Acréscimo da D5 (porta À PARTE para o espelho do painel, que confere `DocumentReviewPort` por igualdade estrita,
 * adotar quando quiser): `POST /v1/admin/drivers/:id/reinstate`, com `Idempotency-Key` e CSRF.
 */
export interface DriverReinstatementPort {
  /**
   * `404 not_found` · `409 driver_not_suspended` · `403 own_registration` · `409 approval_blocked` (há pendência no
   * cadastro: documento vencido ou faltando). Já reativado devolve a reativação original.
   */
  reinstate(driverId: string, idempotencyKey: string): Promise<Result<DriverReinstatement>>;
}

/** Catálogo FECHADO dos `code` da fila de documentos. */
export const DOCUMENT_REVIEW_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  invalid_cursor: { status: 400, message: 'Cursor de paginação inválido.' },
  validation_failed: { status: 400, message: 'Informe o motivo (10 a 500 caracteres).', field: 'reason' },
  idempotency_key_required: { status: 400, message: 'Informe o cabeçalho Idempotency-Key.' },
  unauthorized: { status: 401, message: 'Sessão expirada.' },
  forbidden: { status: 403, message: 'Seu papel não tem acesso a este recurso.' },
  csrf_token_invalid: { status: 403, message: 'Token CSRF ausente ou inválido.' },
  own_registration: { status: 403, message: 'Ninguém decide sobre o próprio cadastro de motorista.' },
  not_found: { status: 404, message: 'Não encontrado.' },
  invalid_transition: { status: 409, message: 'Este documento já foi analisado.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave já foi usada com outro conteúdo.' },
  driver_not_suspended: { status: 409, message: 'Este motorista não está suspenso.' },
  approval_blocked: { status: 409, message: 'Há pendências no cadastro: o motorista não pode voltar a ficar aprovado.' },
  invalid_expires_on: { status: 422, message: 'Data de validade ausente, inválida ou já passada.', field: 'expiresOn' },
  unknown_reason: { status: 422, message: 'Motivo de recusa desconhecido.', field: 'reasonCode' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type DocumentReviewErrorCode = keyof typeof DOCUMENT_REVIEW_ERRORS;

// ------------------------------------------------------------------ tarifa e área (G5, só `dono`)

/**
 * Reautenticação (senha atual + código TOTP) exigida para publicar preço ou comissão (F4,
 * `docs/arquitetura-configuracao-painel.md` §3.1/3.2: "toda mutação sensível"). Acréscimo do F4 — o K0
 * original não previa step-up; o campo entra no MESMO objeto da mutação (como em `ProviderPatchInput` do
 * gateway de pagamento, `apps/admin/src/api/paymentTypes.ts`), nunca como argumento extra do método, para a
 * assinatura de `FareAdminPort` continuar exatamente a do K0.
 */
export interface StepUpInput {
  readonly password: string;
  readonly code: string;
}

/** Tarifa de UMA categoria numa versão (centavos inteiros; os mesmos componentes de `FareRates`, `@vuumbora/domain`). */
export interface CategoryFareRates {
  readonly categorySlug: string;
  readonly baseCents: number;
  readonly perKmCents: number;
  readonly perMinuteCents: number;
  readonly minimumFareCents: number;
}

/** Uma versão de tarifa (`fare_rule_versions`): nunca editada; criar outra fecha a anterior (N8). */
export interface FareTableVersion {
  readonly fareVersionId: string;
  readonly isTest: boolean;
  /** ISO 8601. */
  readonly validFrom: string;
  /** Ausente = vigente. */
  readonly validTo?: string;
  readonly note?: string;
  readonly categories: readonly CategoryFareRates[];
}

/** `POST /v1/admin/fare-tables`. Categoria repetida ou valor negativo: `400 invalid_body`. */
export interface FareTableDraft {
  readonly isTest: boolean;
  readonly note?: string;
  readonly categories: readonly CategoryFareRates[];
  /**
   * Acréscimo do F4: obrigatório para `createFareTable` (publicar preço sempre exige, §3.2) — ausente
   * ou ignorado em `simulate()` (nunca grava nada, nunca checa isto). Opcional no TIPO para o mesmo
   * `FareTableDraft` servir às duas chamadas sem um segundo tipo quase idêntico.
   */
  readonly stepUp?: StepUpInput;
}

/** Uma rota do simulador. */
export interface FareSimulationRoute {
  readonly label?: string;
  readonly distanceM: number;
  readonly durationS: number;
}

/** `POST /v1/admin/fare-tables/simulate`: preço ao passageiro e ganho do motorista com a taxa de 20% e de 25%. */
export interface FareSimulationInput {
  readonly versionDraft: FareTableDraft;
  /** De 1 a 50 rotas. */
  readonly routes: readonly FareSimulationRoute[];
}

export interface FareSimulationRow {
  readonly routeIndex: number;
  readonly categorySlug: string;
  readonly passengerPriceCents: number;
  readonly driverEarningsCents: { readonly fee20: number; readonly fee25: number };
}

export interface FareSimulationResult {
  readonly rows: readonly FareSimulationRow[];
}

export interface FareAdminPort {
  /** Mais recente primeiro. `400 invalid_cursor`. */
  fareTables(input?: { readonly cursor?: string; readonly limit?: number }): Promise<Result<CursorPage<FareTableVersion>>>;
  /** Cria a versão nova e fecha a vigente. `400 invalid_body` · `409 idempotency_key_reused`. */
  createFareTable(draft: FareTableDraft, idempotencyKey: string): Promise<Result<FareTableVersion>>;
  /** Não grava nada. `400 invalid_body`. */
  simulate(input: FareSimulationInput): Promise<Result<FareSimulationResult>>;
  serviceAreas(): Promise<Result<readonly ServiceArea[]>>;
}

/**
 * Catálogo FECHADO dos `code` de tarifa e área. Acréscimo do F4 (step-up, §3.1): `invalid_second_factor`,
 * `password_invalid`, `account_locked`, `two_factor_not_enrolled`, `two_factor_locked` e
 * `two_factor_unavailable` — os mesmos códigos do step-up do gateway de pagamento
 * (`admin-step-up-http.ts`/`admin-auth-http.ts`), nenhum deles existia no K0 porque a tarifa não tinha
 * mutação sensível ainda.
 */
export const FARE_ADMIN_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  invalid_cursor: { status: 400, message: 'Cursor de paginação inválido.' },
  unauthorized: { status: 401, message: 'Sessão expirada.' },
  invalid_second_factor: { status: 401, message: 'Código inválido.' },
  forbidden: { status: 403, message: 'Seu papel não tem acesso a este recurso.' },
  csrf_token_invalid: { status: 403, message: 'Token CSRF ausente ou inválido.' },
  password_invalid: { status: 403, message: 'Senha atual incorreta.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave já foi usada com outro conteúdo.' },
  two_factor_not_enrolled: { status: 409, message: 'Ative a verificação em duas etapas antes de alterar esta configuração.' },
  account_locked: { status: 429, message: 'Muitas tentativas com senha incorreta. Aguarde antes de tentar de novo.' },
  two_factor_locked: { status: 429, message: 'Muitas tentativas com código errado. Tente novamente mais tarde.' },
  two_factor_unavailable: { status: 503, message: 'Verificação em duas etapas indisponível. Contate o responsável técnico.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type FareAdminErrorCode = keyof typeof FARE_ADMIN_ERRORS;

// ------------------------------------------------------------------ comissão e taxa de cancelamento (F4, só `dono`)
//
// Acréscimo do F4: a comissão/cancelamento NÃO existia no K0 (G8 de `docs/arquitetura-configuracao-painel.md`
// §1.3/§2.5). Mesma FORMA da tarifa (migração 0044 "mesma forma de fare_rule_versions") — SEM `isTest`: toda
// `platform_fee_versions` tem autor (`created_by NOT NULL`), não existe variante de teste sem autor como em
// `fare_rule_versions`. `POST /settings/platform-fees` cria E publica numa chamada só, mesma semântica de
// `createFareTable`.

/** Comissão (pontos-base: 2000 = 20%) e taxa de cancelamento (centavos) de UMA categoria numa versão. */
export interface PlatformFeeRates {
  readonly categorySlug: string;
  readonly commissionBp: number;
  readonly cancellationFeeCents: number;
}

/** Uma versão de comissão/cancelamento (`platform_fee_versions`): nunca editada; publicar outra fecha a anterior. */
export interface PlatformFeeVersion {
  readonly feeVersionId: string;
  /** ISO 8601. */
  readonly validFrom: string;
  /** Ausente = vigente. */
  readonly validTo?: string;
  readonly note?: string;
  readonly rates: readonly PlatformFeeRates[];
}

/** `POST /v1/admin/settings/platform-fees`. Categoria repetida ou valor fora da faixa: `400 invalid_body`. */
export interface PlatformFeeDraft {
  readonly note?: string;
  readonly rates: readonly PlatformFeeRates[];
  /** Obrigatório: publicar comissão sempre exige step-up (§3.2, dinheiro). */
  readonly stepUp?: StepUpInput;
}

export interface PlatformFeeAdminPort {
  /** Mais recente primeiro. `400 invalid_cursor`. */
  feeTables(input?: { readonly cursor?: string; readonly limit?: number }): Promise<Result<CursorPage<PlatformFeeVersion>>>;
  /** Cria a versão nova e fecha a vigente. `400 invalid_body` · `409 idempotency_key_reused`. */
  createFeeTable(draft: PlatformFeeDraft, idempotencyKey: string): Promise<Result<PlatformFeeVersion>>;
}

/** Mesmo papel da tarifa (`FARE_ADMIN_ROLES`): comissão também é dinheiro, só `dono`. */
export function canManagePlatformFees(role: AdminRole | null | undefined): boolean {
  return canManageFares(role);
}

/** Catálogo FECHADO dos `code` de comissão e taxa de cancelamento — mesmos códigos de `FARE_ADMIN_ERRORS`. */
export const PLATFORM_FEE_ADMIN_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  invalid_cursor: { status: 400, message: 'Cursor de paginação inválido.' },
  unauthorized: { status: 401, message: 'Sessão expirada.' },
  invalid_second_factor: { status: 401, message: 'Código inválido.' },
  forbidden: { status: 403, message: 'Seu papel não tem acesso a este recurso.' },
  csrf_token_invalid: { status: 403, message: 'Token CSRF ausente ou inválido.' },
  password_invalid: { status: 403, message: 'Senha atual incorreta.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave já foi usada com outro conteúdo.' },
  two_factor_not_enrolled: { status: 409, message: 'Ative a verificação em duas etapas antes de alterar esta configuração.' },
  account_locked: { status: 429, message: 'Muitas tentativas com senha incorreta. Aguarde antes de tentar de novo.' },
  two_factor_locked: { status: 429, message: 'Muitas tentativas com código errado. Tente novamente mais tarde.' },
  two_factor_unavailable: { status: 503, message: 'Verificação em duas etapas indisponível. Contate o responsável técnico.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type PlatformFeeAdminErrorCode = keyof typeof PLATFORM_FEE_ADMIN_ERRORS;

// ------------------------------------------------------------------ corrida administrativa (M5 §9, fatia C0b)
//
// Reconciliado com o servidor real (`apps/api/src/trips/admin-service.ts`/`admin-route.ts`, C11+C12,
// 03/12/2026) — ANTES deste acerto, esta porta documentava um formato que a API nunca devolveu
// (`passengerFirstName`/`categorySlug`/`actor` como objeto único, `cancel()` devolvendo a corrida
// inteira, `activeTrips()` paginado): o painel teve de espelhar a forma de verdade à mão em vez de usar
// este pacote. O plano (`docs/plano-m5.md` §9) não fixa nomes de campo — só "linha do tempo de
// trip_events; N18; toda escrita no audit_log" — então a forma do SERVIDOR é a fonte da verdade aqui,
// não o inverso. Nenhum adaptador `http` existe ainda para esta porta (nem para o resto de `./admin` —
// ver a "Nota para o painel" no topo do arquivo); só o mock.

/** `GET /v1/admin/trips?status=active`. Hoje só existe o filtro `active` (padrão) — SEM paginação (lista operacional, teto fixo de 200, nunca "todas de uma vez"). */
export interface AdminTripListInput {
  readonly status?: 'active';
}

/** Item da lista — sem o detalhe da linha do tempo (isso só vem em `trip()`). IDs puros (não nomes) — o painel resolve nome/foto por fora, se precisar. */
export interface AdminTripSummary {
  readonly tripId: TripId;
  readonly status: TripStatus;
  readonly passengerId: string;
  /** `null` antes da atribuição, ou depois de o motorista deixar de ser o atribuído (A2) — nunca ausente. */
  readonly driverId: string | null;
  readonly categoryId: string;
  /** ISO 8601 — quando a corrida foi pedida. */
  readonly requestedAt: string;
}

/**
 * Uma linha de `trip_events` (`docs/plano-m5.md` §10/I7): acréscimo puro, nunca editada ou apagada.
 * `actorType` reaproveita `CancelActor` (`@vuumbora/domain/trip-lifecycle`, via `../trip/types`) porque é
 * a MESMA família de quem move uma corrida — admin/sistema incluídos (N18); `actorId` é SEPARADO (não um
 * objeto único `actor`) porque o servidor grava os dois como colunas distintas (`trip_events.actor_type`/
 * `actor_id`) e `actor_id` pode ser `null` (ex.: `actorType: 'system'`, como no vencimento da busca).
 */
export interface AdminTripEvent {
  readonly createdAt: string;
  readonly fromStatus: TripStatus | null;
  readonly toStatus: TripStatus;
  readonly actorType: CancelActor;
  readonly actorId: string | null;
  readonly reason: string | null;
}

/** `GET /v1/admin/trips/:id` — o resumo mais origem/destino (só rótulo e endereço) e a linha do tempo inteira, mais antigo primeiro. */
export interface AdminTripDetail extends AdminTripSummary {
  readonly origin: { readonly label: string; readonly address: string };
  readonly destination: { readonly label: string; readonly address: string };
  readonly events: readonly AdminTripEvent[];
}

/** `POST /v1/admin/trips/:id/cancel`. O motivo é OBRIGATÓRIO (toda escrita de admin é auditada). */
export interface AdminCancelTripInput {
  /** 1 a 300 caracteres depois do trim (`admin-route.ts#cancelBodySchema`) — NÃO a régua de 10 a 500 de `SuspendDriverInput.reason`, que é de outra rota. */
  readonly reason: string;
}

/**
 * Corrida travada em `in_progress` bloqueava o passageiro para sempre antes do N18
 * (`active_trip_exists`, `docs/plano-m5.md`) — esta porta é a saída administrativa. `cancel` usa a
 * MESMA regra do domínio (`cancelTrip(status, 'admin')`, `@vuumbora/domain/trip-lifecycle`): um
 * mock que decidisse por conta própria quais estados são cancelináveis poderia divergir do servidor
 * e aprovar (ou recusar) algo que o banco nunca aceitaria — é o erro que a reprovação da rodada 1
 * do C0 identificou noutra invariante (I4), e a razão de reusar o domínio aqui em vez de copiar a
 * lista de estados.
 */
export interface AdminTripPort {
  /** Mais recente primeiro. `400 invalid_body` em filtro inválido. */
  activeTrips(input?: AdminTripListInput): Promise<Result<readonly AdminTripSummary[]>>;
  /** `404 not_found`. Sem filtro de status — qualquer corrida, inclusive já terminal. */
  trip(tripId: TripId): Promise<Result<AdminTripDetail>>;
  /**
   * `404 not_found` · `409 invalid_transition` (corrida já terminal — `completed`/`cancelled`/
   * `failed`) · `409 idempotency_key_reused`. Idempotente: a MESMA chave com o mesmo corpo devolve
   * a MESMA resposta (a corrida já cancelada por essa chamada). Devolve só o `status` novo — não a
   * corrida inteira; quem quiser o detalhe atualizado chama `trip()` depois.
   */
  cancel(tripId: TripId, input: AdminCancelTripInput, idempotencyKey: string): Promise<Result<{ readonly status: TripStatus }>>;
  /**
   * `GET /v1/admin/safety-alerts?cursor&limit` (§8/C15, quadro `ops.sos`) — o alerta que
   * `SafetyPort.raiseAlert` (`../trip/types`) grava, do lado de quem opera. Mais RECENTE primeiro, por
   * cursor — a tabela é `append-only` e cresce sem teto, nunca "todas de uma vez" (diferente de
   * `activeTrips`, que é naturalmente limitado a corridas NÃO terminais). `400 invalid_body` em cursor
   * adulterado.
   */
  safetyAlerts(input?: AdminSafetyAlertListInput): Promise<Result<CursorPage<AdminSafetyAlertSummary>>>;
}

/** `GET /v1/admin/safety-alerts?cursor&limit` — página de 1 a 50 (padrão 20). */
export interface AdminSafetyAlertListInput {
  readonly cursor?: string;
  readonly limit?: number;
}

/** Uma linha de `trip_safety_alerts` (0029/§8) — quem alertou, de onde (se tinha GPS na mão) e quando. */
export interface AdminSafetyAlertSummary {
  readonly alertId: string;
  readonly tripId: TripId;
  readonly raisedByRole: 'passenger' | 'driver';
  readonly raisedById: string;
  /** Best effort — ausente quando quem alertou não tinha GPS na mão. */
  readonly point?: GeoPoint;
  readonly createdAt: string;
}

/** Categoria que o admin pode conceder/revogar (§3.4 do `plano-m5.md`) — `vuumbora`/`pet`/`entrega` não entram aqui. */
export type GrantableDriverCategory = 'conforto' | 'motorista_mulher';

export interface SetDriverCategoryInput {
  readonly categorySlug: GrantableDriverCategory;
  readonly active: boolean;
  /** 10 a 500 caracteres depois do trim — toda concessão/revogação é auditada com motivo. */
  readonly reason: string;
}

export interface AdminDriverCategoryGrant {
  readonly driverId: string;
  readonly categorySlug: GrantableDriverCategory;
  readonly active: boolean;
  readonly reason: string;
  /** ISO 8601 — da ÚLTIMA mudança desta categoria para este motorista (concessão ou revogação). */
  readonly grantedAt: string;
}

/** `PUT /v1/admin/drivers/:id/categories` (M5 §9). */
export interface AdminDriverCategoriesPort {
  /** `404 not_found` (motorista inexistente) · `400 invalid_body` (`categorySlug` fora da lista) · `409 idempotency_key_reused`. */
  set(driverId: string, input: SetDriverCategoryInput, idempotencyKey: string): Promise<Result<AdminDriverCategoryGrant>>;
  /** `404 not_found`. Motorista sem nenhuma concessão: lista vazia, nunca erro. */
  categories(driverId: string): Promise<Result<readonly AdminDriverCategoryGrant[]>>;
}

/**
 * Catálogo FECHADO dos `code` de corrida administrativa e categoria de motorista. `validation_failed`
 * fica SEM régua de tamanho fixa na mensagem de propósito: `AdminTripPort.cancel` exige 1 a 300
 * caracteres (`admin-route.ts#cancelBodySchema`, servidor real); `AdminDriverCategoriesPort.set` ainda
 * não tem rota no servidor (adiado) e hoje só o mock usa 10 a 500 — uma mensagem só não pode citar os
 * dois números sem mentir para um lado.
 */
export const ADMIN_TRIP_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  invalid_cursor: { status: 400, message: 'Cursor de paginação inválido.' },
  validation_failed: { status: 400, message: 'Informe o motivo.', field: 'reason' },
  idempotency_key_required: { status: 400, message: 'Informe o cabeçalho Idempotency-Key.' },
  unauthorized: { status: 401, message: 'Sessão expirada.' },
  forbidden: { status: 403, message: 'Seu papel não tem acesso a este recurso.' },
  csrf_token_invalid: { status: 403, message: 'Token CSRF ausente ou inválido.' },
  not_found: { status: 404, message: 'Não encontrado.' },
  invalid_transition: { status: 409, message: 'Esta corrida já terminou.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave já foi usada com outro conteúdo.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type AdminTripErrorCode = keyof typeof ADMIN_TRIP_ERRORS;

// ------------------------------------------------------------------ fila LGPD (fase L0, `docs/arquitetura-antifraude-e-fila-lgpd.md` §B)

/** Quem registra, tria e lê a fila LGPD (LG-D1: é quem lê o `contato@` na prática). Exportar/corrigir/excluir (fases L2-L4) fica só com `dono` (LG-D2). */
export const PRIVACY_QUEUE_ROLES: readonly AdminRole[] = ['dono', 'suporte'];

export function canManagePrivacyQueue(role: AdminRole | null | undefined): boolean {
  return !!role && PRIVACY_QUEUE_ROLES.includes(role);
}

/** `fulfil/*` (execução — exportar/corrigir/excluir) é SÓ `dono` (LG-D2), nunca `suporte`. */
export function canExecutePrivacyRequest(role: AdminRole | null | undefined): boolean {
  return role === 'dono';
}

export const PRIVACY_REQUEST_TYPES = [
  'confirmation', 'access', 'portability', 'correction', 'deletion', 'sharing_info',
  'consent_revocation', 'objection', 'automated_review', 'other',
] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];

/** Espelha `privacy_requests_status_valid` (0050). Execução (fases L2-L4) ainda não tem rota — só a máquina de estados já existe no banco. */
export type PrivacyRequestStatus =
  | 'received' | 'identity_pending' | 'in_progress' | 'waiting_requester'
  | 'fulfilled' | 'partially_fulfilled' | 'refused' | 'withdrawn';

/** Calculado a cada resposta (NUNCA gravado) — `due_soon` é ≤ 3 dias (§B3). */
export type PrivacyRequestDueStatus = 'on_time' | 'due_soon' | 'overdue';

/** Espelha `privacy_requests_identity_status_valid` (0050). `identityMethod` só existe quando `verified`/`failed`. */
export type PrivacyRequestIdentityStatus = 'pending' | 'verified' | 'failed' | 'not_required';
export type PrivacyRequestIdentityMethod = 'app_session' | 'email_code' | 'manual';

/** Mesmo `subjectKind`, exceto `'unidentified'` — vincular é sempre a UM sujeito concreto (fase L1). */
export const CONCRETE_SUBJECT_KINDS = ['account', 'driver_application', 'waitlist'] as const;
export type ConcretePrivacySubjectKind = (typeof CONCRETE_SUBJECT_KINDS)[number];

/** `GET /v1/admin/privacy/requests?status&type&due&cursor&limit`. */
export interface PrivacyRequestQueueInput {
  readonly status?: PrivacyRequestStatus;
  readonly type?: PrivacyRequestType;
  readonly due?: 'overdue' | 'soon';
  readonly cursor?: string;
  readonly limit?: number;
}

/** Sem `requesterEmail` nem `description` na lista (mesmo padrão de `DocumentReviewQueueItem` sem CPF/CNH) — só o detalhe mostra. */
export interface PrivacyRequestQueueItem {
  readonly id: string;
  readonly protocol: string;
  readonly type: PrivacyRequestType;
  readonly channel: 'email' | 'self_service' | 'app' | 'other';
  readonly subjectKind: 'account' | 'driver_application' | 'waitlist' | 'unidentified';
  readonly identityStatus: PrivacyRequestIdentityStatus;
  readonly identityMethod: PrivacyRequestIdentityMethod | null;
  readonly status: PrivacyRequestStatus;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly deadlineDaysApplied: number;
  readonly dueStatus: PrivacyRequestDueStatus;
  /** Fase L7 (§A3, art. 20): caso do antifraude vinculado — só não-nulo quando `type === 'automated_review'`. */
  readonly riskCaseId: string | null;
  /** Concorrência otimista (fase L1): `subject`/`identity/confirm` exigem o valor ATUAL em `expectedVersion`. */
  readonly version: number;
  readonly createdAt: string;
}

/** `POST /v1/admin/privacy/requests` — registra pedido chegado por e-mail (`channel` fica sempre `'email'`; `type='other'` cobre o que não está na lista). */
export interface CreatePrivacyRequestInput {
  readonly type: PrivacyRequestType;
  readonly requesterEmail: string;
  /** ≤ 2000 caracteres. */
  readonly description?: string;
  /** `AAAA-MM-DD` — o dia em que o e-mail CHEGOU, não o dia do registro no painel (§B1; `due_at` conta a partir daqui). */
  readonly receivedAt: string;
}

export interface PrivacyRequestEvent {
  readonly kind: string;
  readonly fromStatus: PrivacyRequestStatus | null;
  readonly toStatus: PrivacyRequestStatus | null;
  readonly adminId: string | null;
  readonly actor: 'admin' | 'system';
  readonly note: string | null;
  readonly createdAt: string;
}

/** `GET /v1/admin/privacy/requests/:id` — com e-mail do titular e a trilha completa (§B4). */
export interface PrivacyRequestDetail extends PrivacyRequestQueueItem {
  readonly requesterEmail: string;
  readonly description: string | null;
  readonly events: readonly PrivacyRequestEvent[];
}

/** `POST /v1/admin/privacy/subject-lookup` — busca por e-mail em contas, candidaturas e inscrições (§B5/§B7). */
export interface PrivacySubjectLookupInput {
  readonly email: string;
}

export interface PrivacySubjectAccountMatch {
  readonly id: string;
  readonly accountType: 'passenger' | 'driver';
  readonly email: string;
  readonly fullName: string;
  readonly status: string;
  readonly createdAt: string;
}

export interface PrivacySubjectDriverApplicationMatch {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly status: string;
  readonly createdAt: string;
}

export interface PrivacySubjectWaitlistMatch {
  readonly id: string;
  readonly email: string;
  readonly createdAt: string;
}

/** Mais de uma conta é esperado (a mesma pessoa pode ter conta de passageiro E de motorista). */
export interface PrivacySubjectLookupResult {
  readonly accounts: readonly PrivacySubjectAccountMatch[];
  readonly driverApplications: readonly PrivacySubjectDriverApplicationMatch[];
  readonly waitlistSignups: readonly PrivacySubjectWaitlistMatch[];
}

/** `POST /v1/admin/privacy/requests/:id/subject` — vincula o pedido a UM sujeito concreto (fase L1). */
export interface LinkPrivacySubjectInput {
  readonly subjectKind: ConcretePrivacySubjectKind;
  readonly subjectId: string;
  readonly expectedVersion: number;
}

/**
 * `POST /v1/admin/privacy/requests/:id/risk-case` — vincula o pedido ao caso do antifraude que originou
 * a contenção automática (fase L7, art. 20 — §A3). Só pedido `type === 'automated_review'`.
 */
export interface LinkRiskCaseInput {
  readonly riskCaseId: string;
  readonly expectedVersion: number;
}

/**
 * `POST /v1/admin/privacy/requests/:id/identity/confirm` — `{ code, expectedVersion }` confere o código
 * enviado por `sendIdentityCode` (só pedido vinculado a CONTA); `{ method: "manual", note, expectedVersion }`
 * registra verificação fora do sistema (nota obrigatória, papel `dono` só).
 */
export type ConfirmPrivacyIdentityInput =
  | { readonly code: string; readonly expectedVersion: number }
  | { readonly method: 'manual'; readonly note: string; readonly expectedVersion: number };

/** `POST /v1/admin/privacy/requests/:id/fulfil/correction` — corrige a CONTA vinculada (fase L3, só `account`). */
export interface CorrectPrivacySubjectInput {
  /** Ausente = não muda. */
  readonly fullName?: string;
  /** Ausente = não muda; `null` limpa o telefone. */
  readonly phone?: string | null;
}

export interface CorrectPrivacySubjectResult {
  /** Campos que de fato mudaram — vazio quando o pedido já tinha os valores pedidos (reenvio idempotente). */
  readonly fields: readonly ('fullName' | 'phone')[];
}

/**
 * `POST /v1/admin/privacy/requests/:id/fulfil/export` — fase L2 (§B5/§B7). `stepUp` é SEMPRE obrigatório
 * aqui (diferente de `FareTableDraft.stepUp`, condicional): toda execução desta rota exige reautenticação.
 */
export interface FulfilPrivacyExportInput {
  readonly stepUp: StepUpInput;
}

export interface FulfilPrivacyExportResult {
  /** `false` quando o provedor de e-mail falhou DEPOIS do token já criado — o link existe, mas não foi
   * entregue (o admin decide se tenta de novo com outra `Idempotency-Key`). */
  readonly emailSent: boolean;
  /** ISO 8601 — validade do link (7 dias, §B5), nunca o token em si (LG4/LG5: o token não aparece aqui). */
  readonly expiresAt: string;
}

/**
 * `POST /v1/admin/privacy/requests/:id/fulfil/deletion` — fase L4 (§B7/§B9, JU-13). Como `fulfilExport`,
 * `stepUp` é SEMPRE obrigatório: esta é a execução irreversível da fila.
 */
export interface FulfilPrivacyDeletionInput {
  readonly stepUp: StepUpInput;
}

export interface FulfilPrivacyDeletionResult {
  /** O que foi eliminado — decidido pelo VÍNCULO do pedido, nunca escolhido na tela. */
  readonly outcome: 'account_deleted' | 'application_deleted' | 'waitlist_deleted';
}

/**
 * Fases L0+L1+L2+L3+L4: registrar, listar, ver detalhe, buscar/vincular sujeito, verificar identidade,
 * exportar, corrigir nome/telefone e eliminar. `Idempotency-Key` NÃO é exigido em L0/L1 — o documento só
 * a torna obrigatória em `fulfil/*` (execução irreversível): `correctSubject`/`fulfilExport`/
 * `fulfilDeletion` EXIGEM o cabeçalho.
 */
export interface AdminPrivacyPort {
  /** `400 invalid_body` · `400 invalid_cursor`. */
  queue(input?: PrivacyRequestQueueInput): Promise<Result<CursorPage<PrivacyRequestQueueItem>>>;
  /** `422 received_at_out_of_range` (`fields.receivedAt`) · `400 invalid_body`. */
  create(input: CreatePrivacyRequestInput): Promise<Result<PrivacyRequestQueueItem>>;
  /** `404 not_found`. Cada chamada é uma visualização auditada (`privacy_request.viewed`). */
  request(requestId: string): Promise<Result<PrivacyRequestDetail>>;
  /** `400 invalid_body`. Nunca audita o e-mail buscado, só a contagem de cada tipo. Limite de taxa próprio. */
  subjectLookup(input: PrivacySubjectLookupInput): Promise<Result<PrivacySubjectLookupResult>>;
  /** `404 not_found` · `404 subject_not_found` · `409 request_closed` · `409 request_conflict` · `400 invalid_body`. */
  linkSubject(requestId: string, input: LinkPrivacySubjectInput): Promise<Result<PrivacyRequestDetail>>;
  /**
   * Fase L7 (art. 20, §A3). Eleva a prioridade do caso para `'high'` (nunca desce). Religar ao MESMO
   * caso já vinculado é no-op (idempotente); a outro caso é recusa. `404 not_found` · `409 request_closed` ·
   * `409 request_conflict` · `409 request_type_not_applicable` (pedido não é `automated_review`) ·
   * `404 risk_case_not_found` · `409 subject_mismatch` (pedido vinculado a conta diferente da do caso) ·
   * `409 risk_case_already_linked` (já vinculado a OUTRO caso) · `400 invalid_body`.
   */
  linkRiskCase(requestId: string, input: LinkRiskCaseInput): Promise<Result<PrivacyRequestDetail>>;
  /**
   * `404 not_found` · `409 request_closed` · `409 subject_not_linked` (pedido não vinculado a CONTA) ·
   * `429 code_rate_limited` (3 por pedido por dia) · `503 unavailable`.
   */
  sendIdentityCode(requestId: string): Promise<Result<{ readonly emailSent: boolean }>>;
  /**
   * `404 not_found` · `409 request_closed` · `409 request_conflict` · `409 subject_not_linked` ·
   * `409 type_not_applicable` (`code` exige sujeito `account`) · `403 forbidden` (`manual` só `dono`) ·
   * `400 invalid_code` (`attemptsLeft`) · `429 code_locked` · `400 code_expired` · `400 invalid_body`.
   */
  confirmIdentity(requestId: string, input: ConfirmPrivacyIdentityInput): Promise<Result<PrivacyRequestDetail>>;
  /**
   * Fase L3. Só `dono` (`403 forbidden`, LG-D2). `404 not_found` · `409 request_closed` ·
   * `409 subject_not_linked` (pedido `unidentified`) · `409 identity_not_verified` (LG1) ·
   * `409 type_not_applicable` (sujeito `driver_application`/`waitlist` — só `account` corrige) ·
   * `400 invalid_body` · `400 idempotency_key_required`.
   */
  correctSubject(requestId: string, input: CorrectPrivacySubjectInput, idempotencyKey: string): Promise<Result<CorrectPrivacySubjectResult>>;
  /**
   * Fase L2. Só `dono` (`403 forbidden`, LG-D2). `404 not_found` · `409 request_closed` ·
   * `409 subject_not_linked` (pedido `unidentified`) · `409 identity_not_verified` (LG1) ·
   * `409 request_conflict` (o pedido mudou de titular durante o step-up: nada é enviado) ·
   * `400 invalid_body` · `400 idempotency_key_required` · `503 unavailable` (link não configurado) ·
   * mais os códigos do step-up (`401 invalid_second_factor`, `403 password_invalid`,
   * `409 two_factor_not_enrolled`, `429 account_locked`, `429 two_factor_locked`,
   * `503 two_factor_unavailable`) — mesmos de `FareAdminPort.createFareTable`.
   */
  fulfilExport(requestId: string, input: FulfilPrivacyExportInput, idempotencyKey: string): Promise<Result<FulfilPrivacyExportResult>>;
  /**
   * Fase L4 — IRREVERSÍVEL. Só `dono` (`403 forbidden`, LG-D2). O que é eliminado vem do vínculo do
   * pedido (conta, candidatura ou lista de espera), nunca de escolha na tela. `404 not_found` ·
   * `409 request_closed` · `409 subject_not_linked` · `409 identity_not_verified` (LG1) ·
   * `409 active_trip` (corrida não terminal, LG2) · `409 driver_already_linked` (candidatura já virou
   * conta de motorista: exclua a CONTA) · `409 idempotency_key_reused` (mesma chave, outro conteúdo) ·
   * `409 request_conflict` (o pedido mudou de titular durante o step-up: nada é apagado) ·
   * `400 invalid_body` · `400 idempotency_key_required` · `503 unavailable` · mais os códigos do
   * step-up, iguais aos de `fulfilExport`.
   */
  fulfilDeletion(requestId: string, input: FulfilPrivacyDeletionInput, idempotencyKey: string): Promise<Result<FulfilPrivacyDeletionResult>>;
}

/** Catálogo FECHADO dos `code` da fila LGPD (fases L0+L1+L2+L3). Acréscimo do L2 (step-up, §B7): os
 * mesmos códigos de `FARE_ADMIN_ERRORS` (`invalid_second_factor`, `password_invalid`, `account_locked`,
 * `two_factor_not_enrolled`, `two_factor_locked`, `two_factor_unavailable`) — nenhum deles existia antes
 * porque a fila LGPD não tinha mutação com step-up. */
export const ADMIN_PRIVACY_ERRORS = {
  invalid_body: { status: 400, message: 'Dados inválidos.' },
  invalid_cursor: { status: 400, message: 'Cursor de paginação inválido.' },
  invalid_code: { status: 400, message: 'Código incorreto.' },
  code_expired: { status: 400, message: 'Código expirado ou inexistente. Peça um novo código.' },
  idempotency_key_required: { status: 400, message: 'Informe o cabeçalho Idempotency-Key.' },
  unauthorized: { status: 401, message: 'Sessão expirada.' },
  invalid_second_factor: { status: 401, message: 'Código inválido.' },
  forbidden: { status: 403, message: 'Seu papel não tem acesso a este recurso.' },
  csrf_token_invalid: { status: 403, message: 'Token CSRF ausente ou inválido.' },
  password_invalid: { status: 403, message: 'Senha atual incorreta.' },
  not_found: { status: 404, message: 'Pedido não encontrado.' },
  subject_not_found: { status: 404, message: 'Sujeito não encontrado.' },
  // L7 (art. 20, §A3): vincular o pedido ao caso do antifraude.
  risk_case_not_found: { status: 404, message: 'Caso de risco não encontrado.' },
  received_at_out_of_range: {
    status: 422,
    message: 'A data em que o e-mail chegou é inválida (não pode ser no futuro nem mais antiga que 30 dias).',
    field: 'receivedAt',
  },
  request_closed: { status: 409, message: 'Este pedido já foi encerrado.' },
  request_conflict: { status: 409, message: 'Outra pessoa já alterou este pedido. Recarregue e tente novamente.' },
  // L7 (art. 20, §A3): vincular o pedido ao caso do antifraude.
  request_type_not_applicable: { status: 409, message: 'Este vínculo só vale para pedidos de revisão de decisão automatizada (art. 20).' },
  subject_mismatch: { status: 409, message: 'O pedido precisa estar vinculado à mesma conta do caso de risco.' },
  risk_case_already_linked: { status: 409, message: 'Este pedido já está vinculado a outro caso de risco.' },
  subject_not_linked: { status: 409, message: 'Vincule o pedido a um sujeito antes de verificar a identidade.' },
  type_not_applicable: { status: 409, message: 'Este método de verificação não se aplica a este tipo de sujeito.' },
  identity_not_verified: { status: 409, message: 'Verifique a identidade do titular antes de executar este pedido.' },
  // L4 (`fulfilDeletion`): corrida não terminal (LG2) e candidatura que já virou conta de motorista.
  active_trip: { status: 409, message: 'O titular tem uma corrida em andamento. A exclusão só pode ser executada depois que ela terminar.' },
  driver_already_linked: { status: 409, message: 'Esta candidatura já está vinculada a uma conta de motorista. Exclua a CONTA, não a candidatura.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave já foi usada com outro conteúdo.' },
  two_factor_not_enrolled: { status: 409, message: 'Ative a verificação em duas etapas antes de alterar esta configuração.' },
  code_locked: { status: 429, message: 'Muitas tentativas com este código. Peça um novo código.' },
  code_rate_limited: { status: 429, message: 'Limite de códigos deste pedido hoje foi atingido. Tente novamente mais tarde.' },
  account_locked: { status: 429, message: 'Muitas tentativas com senha incorreta. Aguarde antes de tentar de novo.' },
  two_factor_locked: { status: 429, message: 'Muitas tentativas com código errado. Tente novamente mais tarde.' },
  two_factor_unavailable: { status: 503, message: 'Verificação em duas etapas indisponível. Contate o responsável técnico.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

// ------------------------------------------------------------------ pacote de dados público (fase L2, `GET /v1/privacy/exports/:token`)
//
// Leitura PÚBLICA do link de uso único (§B5) — nenhuma conta por trás desta porta (nem admin, nem app) e
// nenhuma sessão: mesmo raciocínio de `PublicShareViewPort` (`../trip/types.ts`, C12) — quem CRIA o link é
// o painel (`AdminPrivacyPort.fulfilExport`, acima), quem LÊ é a página pública, então a porta é outra.

export interface PrivacyExportConsent {
  readonly document: string;
  readonly version: string;
  readonly acceptedAt: string;
}

/** Sem `installationId` (§B5). */
export interface PrivacyExportDevice {
  readonly platform: string;
  readonly deviceLabel: string | null;
  readonly appVersion: string | null;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly revokedAt: string | null;
}

/** Endereços como estão HOJE: se a corrida já passou pela anonimização por retenção, já vêm anonimizados — este tipo não distingue os dois casos. */
export interface PrivacyExportTrip {
  readonly id: string;
  readonly role: 'passenger' | 'driver';
  readonly status: string;
  readonly categorySlug: string;
  readonly originLabel: string;
  readonly originAddress: string;
  readonly destinationLabel: string;
  readonly destinationAddress: string;
  readonly finalPriceCents: number | null;
  readonly requestedAt: string;
  readonly completedAt: string | null;
  readonly cancelledAt: string | null;
}

/** Só avaliações DADAS pelo titular (nunca as recebidas, §B5). */
export interface PrivacyExportRatingGiven {
  readonly tripId: string;
  readonly stars: number;
  readonly comment: string | null;
  readonly createdAt: string;
}

/** Sem `suspensionReason` nem id de quem suspendeu (nota/ator interno, LG5). CPF/CNH ficam dentro: são dado do PRÓPRIO titular. */
export interface PrivacyExportDriverProfile {
  readonly status: string;
  readonly linkedAt: string;
  readonly approvedAt: string | null;
  readonly suspendedAt: string | null;
  readonly cpf: string | null;
  readonly cnhNumber: string | null;
  readonly cnhCategory: string | null;
  readonly cnhExpiresOn: string | null;
}

export interface PrivacyExportVehicle {
  readonly plate: string;
  readonly brand: string;
  readonly model: string;
  readonly manufactureYear: number;
  readonly color: string;
  readonly status: string;
  readonly createdAt: string;
}

/** Só metadados (tipo, situação, datas) — nunca o arquivo, `storageKey`, hash nem nota interna do revisor (LG5). */
export interface PrivacyExportDriverDocument {
  readonly typeCode: string;
  readonly status: string;
  readonly createdAt: string;
  readonly submittedAt: string | null;
  readonly reviewedAt: string | null;
  readonly expiresOn: string | null;
  readonly rejectionCode: string | null;
}

export interface PrivacyExportAccountSubject {
  readonly kind: 'account';
  readonly accountType: 'passenger' | 'driver';
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly birthDate: string | null;
  readonly status: string;
  readonly createdAt: string;
  readonly consents: readonly PrivacyExportConsent[];
  readonly devices: readonly PrivacyExportDevice[];
  readonly trips: readonly PrivacyExportTrip[];
  readonly ratingsGiven: readonly PrivacyExportRatingGiven[];
  /** Só presente para conta `passenger` com favorito definido. */
  readonly favoriteDriverId?: string;
  /** Só presente para conta `driver` já vinculada em `drivers`. */
  readonly driver?: PrivacyExportDriverProfile & { readonly vehicles: readonly PrivacyExportVehicle[]; readonly documents: readonly PrivacyExportDriverDocument[] };
}

export interface PrivacyExportDriverApplicationSubject {
  readonly kind: 'driver_application';
  readonly name: string;
  readonly email: string;
  readonly phone: string;
  readonly city: string;
  readonly state: string;
  readonly status: string;
  readonly createdAt: string;
}

export interface PrivacyExportWaitlistSubject {
  readonly kind: 'waitlist';
  readonly email: string;
  readonly profile: string | null;
  readonly createdAt: string;
}

export type PrivacyExportSubject = PrivacyExportAccountSubject | PrivacyExportDriverApplicationSubject | PrivacyExportWaitlistSubject;

/** O que `GET /v1/privacy/exports/:token` devolve. `protocol` identifica o pedido sem expor o id interno. */
export interface PrivacyExportPackage {
  readonly protocol: string;
  readonly generatedAt: string;
  readonly subject: PrivacyExportSubject;
}

export interface PublicPrivacyExportPort {
  /**
   * `404 not_found`: token inexistente, já usado ou vencido — os três iguais, de propósito (LG4, mesmo
   * padrão de `PublicShareViewPort.view`). Uso único: uma segunda chamada com o MESMO token também
   * devolve `not_found`.
   */
  view(token: string): Promise<Result<PrivacyExportPackage>>;
}

/** Catálogo FECHADO da leitura pública do pacote (fase L2). */
export const PRIVACY_EXPORT_PUBLIC_ERRORS = {
  not_found: { status: 404, message: 'Link inválido, vencido ou já usado.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

// ------------------------------------------------------------------ casos do antifraude (fase A2, `docs/arquitetura-antifraude-e-fila-lgpd.md` §A2/§A6)

/** Quem vê e decide a fila de casos do antifraude (§A6). Abrir caso à mão, assumir e regras com step-up são A3. */
export const RISK_CASE_ROLES: readonly AdminRole[] = ['dono', 'operacao'];

export function canManageRiskCases(role: AdminRole | null | undefined): boolean {
  return !!role && RISK_CASE_ROLES.includes(role);
}

export type RiskCaseStatus = 'open' | 'in_review' | 'resolved';
export type RiskCasePriority = 'normal' | 'high';
export type RiskSubjectKind = 'passenger' | 'driver';

/** Espelha `risk_cases_resolution_valid` (0051). */
export type RiskCaseResolution = 'dismissed' | 'warned' | 'blocked' | 'suspended' | 'hold_released';

/** `GET /v1/admin/risk/cases?status&priority&subjectKind&cursor&limit`. */
export interface RiskCaseQueueInput {
  readonly status?: RiskCaseStatus;
  readonly priority?: RiskCasePriority;
  readonly subjectKind?: RiskSubjectKind;
  readonly cursor?: string;
  readonly limit?: number;
}

/** Sem e-mail nem nome na lista (mesmo padrão de `PrivacyRequestQueueItem`) — só o detalhe mostra. */
export interface RiskCaseQueueItem {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: RiskSubjectKind;
  readonly status: RiskCaseStatus;
  readonly priority: RiskCasePriority;
  readonly openedAt: string;
  readonly lastSignalAt: string | null;
  readonly signalCount: number;
  readonly resolvedAt: string | null;
  readonly resolution: RiskCaseResolution | null;
}

export interface RiskCaseSubject {
  readonly id: string;
  readonly publicId: string;
  readonly accountType: RiskSubjectKind;
  readonly status: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly blockedAt: string | null;
  readonly driverStatus: string | null;
  readonly suspendedAt: string | null;
}

/** Uma observação de regra sobre o sujeito (§A4) — `evidence` só leva números e UUIDs, nunca texto livre. */
export interface RiskCaseSignal {
  readonly id: string;
  readonly ruleCode: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly observedValue: number;
  readonly thresholdApplied: number;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

/** A contenção automática do caso (§A3/§A4) — criá-la/liberá-la isoladamente é A3; aqui só aparece no detalhe. */
export interface RiskCaseHold {
  readonly id: string;
  readonly kind: 'no_new_trips' | 'no_new_offers';
  readonly ruleCode: string;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly releasedAt: string | null;
  readonly releaseReason: 'expired' | 'cleared' | 'converted' | null;
}

/** `GET /v1/admin/risk/cases/:id` — sujeito resumido, sinais e contenções (§A6). */
export interface RiskCaseDetail {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: RiskSubjectKind;
  readonly status: RiskCaseStatus;
  readonly priority: RiskCasePriority;
  readonly openedAt: string;
  readonly openedBy: string | null;
  readonly assignedTo: string | null;
  readonly lastSignalAt: string | null;
  readonly signalCount: number;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolution: RiskCaseResolution | null;
  readonly resolutionNote: string | null;
  readonly version: number;
  /** `null` quando a conta do sujeito já não existe mais (ex.: excluída pela LGPD depois do caso aberto). */
  readonly subject: RiskCaseSubject | null;
  readonly signals: readonly RiskCaseSignal[];
  readonly holds: readonly RiskCaseHold[];
}

/** Espelha `risk_rules_code_valid` (0051) — catálogo FECHADO de 14 regras, nunca cresce sem migração. */
export const RISK_RULE_CODES = [
  'ACC_MULTI_REGISTER_IP', 'ACC_SHARED_INSTALLATION', 'ACC_TOKEN_REUSE', 'ACC_LOGIN_FAILURE_SPREAD',
  'PAX_CANCEL_AFTER_ACCEPT', 'PAX_QUOTE_FLOOD', 'PAX_RATING_ABUSE', 'DRV_CANCEL_AFTER_ACCEPT',
  'DRV_PICKUP_CODE_EXHAUSTED', 'DRV_DISTANCE_MISMATCH', 'PAIR_REPEATED_SHORT_TRIPS', 'DRV_SAFETY_ALERTS',
  'APP_SHARED_PHONE', 'VEH_PLATE_REUSED',
] as const;
export type RiskRuleCode = (typeof RISK_RULE_CODES)[number];

/** `signal`: só registra. `case`: abre/alimenta caso. `hold`: idem + contenção automática (§A3). */
export type RiskRuleAction = 'signal' | 'case' | 'hold';

/** Uma linha de `risk_rules` (fase A3, §A6). `threshold`/`windowHours`/`holdHours` nulos quando a regra nunca foi configurada. */
export interface RiskRule {
  readonly code: RiskRuleCode;
  readonly action: RiskRuleAction;
  readonly enabled: boolean;
  readonly threshold: number | null;
  readonly windowHours: number | null;
  readonly holdHours: number | null;
  readonly configVersion: string;
  readonly updatedBy: string | null;
  readonly updatedAt: string;
}

/**
 * `POST /v1/admin/risk/rules/:code`. `holdHours` só é obrigatório (banco, 1 a 168) quando `action` resulta
 * em `'hold'`. `stepUp` só é exigido quando a mudança LIGA a contenção (ver `AdminRiskPort.updateRule`).
 */
export interface RiskRulePatchInput {
  readonly action?: RiskRuleAction;
  readonly enabled?: boolean;
  readonly threshold?: number;
  readonly windowHours?: number;
  readonly holdHours?: number;
  readonly expectedConfigVersion: string;
  readonly stepUp?: StepUpInput;
}

/**
 * `POST /v1/admin/risk/cases/:id/resolve` — `blocked` só serve a sujeito `passenger`, `suspended` só a
 * `driver` (`409 resolution_not_applicable` fora disso); `expectedVersion` é concorrência otimista
 * (`409 case_conflict` se alguém resolveu/alterou o caso antes).
 */
export interface ResolveRiskCaseInput {
  readonly resolution: RiskCaseResolution;
  /** 10 a 500 caracteres — também é o motivo do bloqueio/suspensão quando a resolução aciona um dos dois. */
  readonly note: string;
  readonly expectedVersion: number;
}

export interface ResolveRiskCaseResult {
  readonly id: string;
  readonly status: 'resolved';
  readonly resolution: RiskCaseResolution;
  readonly resolvedAt: string;
  readonly version: number;
}

/** `POST /v1/admin/risk/cases` — abrir caso à mão (§A6). `opened_by` é SEMPRE o admin da sessão. */
export interface OpenRiskCaseInput {
  readonly subjectAccountId: string;
  /** 10 a 500 caracteres — o CONTEXTO da denúncia, nunca a conduta decidida (isso só nasce no `resolve`). */
  readonly note: string;
}

/** Forma reduzida do caso (sem sujeito/sinais/contenções) — devolvida por `openCase` e `assignCase`. */
export interface OpenRiskCaseResult {
  readonly id: string;
  readonly subjectAccountId: string;
  readonly subjectKind: RiskSubjectKind;
  readonly status: RiskCaseStatus;
  readonly priority: RiskCasePriority;
  readonly openedAt: string;
  readonly openedBy: string | null;
  readonly version: number;
}

export interface AssignRiskCaseResult {
  readonly id: string;
  readonly assignedTo: string;
  readonly version: number;
}

/** `POST /v1/admin/risk/holds/:id/release` — soltar a contenção antes do prazo (§A6). */
export interface ReleaseRiskHoldInput {
  /** 10 a 500 caracteres. */
  readonly note: string;
}

/** `releaseReason` é SEMPRE `'cleared'` aqui — `'expired'`/`'converted'` nunca nascem desta rota. */
export interface ReleaseRiskHoldResult {
  readonly id: string;
  readonly caseId: string;
  readonly releasedAt: string;
  readonly releasedBy: string;
  readonly releaseReason: 'cleared';
}

/**
 * Fases A2+A3: listar a fila, o detalhe, abrir caso à mão, assumir, resolver e liberar contenção isolada.
 * `Idempotency-Key` É exigido em TODA mutação (padrão de `admin-passenger-route.ts`) — SEM step-up (são
 * decisões de CASO/contenção, não mutação de configuração, §A6). As rotas de REGRA (`rules`/`updateRule`,
 * fase A3) entraram abaixo, no mesmo port — erros delas estão em `ADMIN_RISK_RULE_ERRORS`, não aqui.
 */
export interface AdminRiskPort {
  /** `400 invalid_query` · `400 invalid_cursor`. */
  cases(input?: RiskCaseQueueInput): Promise<Result<CursorPage<RiskCaseQueueItem>>>;
  /** `404 not_found`. Cada chamada é uma visualização auditada (`risk_case.viewed`). */
  caseDetail(caseId: string): Promise<Result<RiskCaseDetail>>;
  /**
   * `404 not_found` (sujeito não existe) · `409 case_already_open` (já existe caso não resolvido deste
   * sujeito — o erro traz `caseId` do caso existente) · `409 idempotency_key_reused`.
   */
  openCase(input: OpenRiskCaseInput, idempotencyKey: string): Promise<Result<OpenRiskCaseResult>>;
  /**
   * Reivindica o caso para o ADMIN DA SESSÃO (nunca do corpo — não há corpo); sobrescreve qualquer
   * responsável anterior e move `open` → `in_review`. `404 not_found` · `409 case_already_resolved` ·
   * `409 idempotency_key_reused` (mesma chave usada por um admin DIFERENTE do que assumiu antes).
   */
  assignCase(caseId: string, idempotencyKey: string): Promise<Result<AssignRiskCaseResult>>;
  /**
   * `403 own_registration` · `409 case_already_resolved` · `409 case_conflict` ·
   * `409 resolution_not_applicable` · `403 driver_suspend_role_required` (o gatilho `drivers_suspender_role`
   * do banco só aceita `suspended_by` de `dono`/`revisor_documentos` — `operacao` nunca consegue `suspended`,
   * mesmo tendo acesso à rota).
   */
  resolveCase(caseId: string, input: ResolveRiskCaseInput, idempotencyKey: string): Promise<Result<ResolveRiskCaseResult>>;
  /**
   * Solta a contenção antes do prazo — NÃO devolve o motorista ao ar sozinho (só a PRÓXIMA tentativa dele
   * de ficar online passa a valer; ver o comentário em `risk-case-service.ts#releaseHold` no servidor).
   * `404 not_found` · `409 hold_already_released` · `409 idempotency_key_reused`.
   */
  releaseHold(holdId: string, input: ReleaseRiskHoldInput, idempotencyKey: string): Promise<Result<ReleaseRiskHoldResult>>;
  /** `GET /v1/admin/risk/rules` (fase A3, §A6) — o catálogo FECHADO inteiro (14 linhas), por código. Só `dono`. */
  rules(): Promise<Result<readonly RiskRule[]>>;
  /**
   * `POST /v1/admin/risk/rules/:code` (fase A3, §A6). Só `dono`. `expectedConfigVersion` é SEMPRE
   * obrigatório (diferente das outras configurações do painel) — `409 config_conflict` se não bater.
   * Step-up (`stepUp`) é CONDICIONAL: só exigido quando a mudança faz a regra passar a ter `enabled=true
   * AND action='hold'` (liga a contenção automática); mandar sem `stepUp` nesse caso devolve
   * `409 step_up_required` — peça o 2FA e reenvie o mesmo corpo com `stepUp` preenchido. Nos demais casos
   * `stepUp`, se vier, é ignorado. `409 enabled_requires_config` (liga sem threshold/windowHours) ·
   * `409 hold_requires_duration` (`action='hold'` sem `holdHours`). Erros em `ADMIN_RISK_RULE_ERRORS`.
   */
  updateRule(code: RiskRuleCode, patch: RiskRulePatchInput): Promise<Result<RiskRule>>;
}

/** Catálogo FECHADO dos `code` dos casos do antifraude (fases A2+A3). */
export const ADMIN_RISK_ERRORS = {
  invalid_query: { status: 400, message: 'Parâmetros de filtro inválidos.' },
  invalid_cursor: { status: 400, message: 'Cursor de paginação inválido.' },
  validation_failed: { status: 400, message: 'Dados inválidos. Confira os campos informados (nota entre 10 e 500 caracteres).', field: 'note' },
  idempotency_key_required: { status: 400, message: 'Informe o cabeçalho Idempotency-Key.' },
  unauthorized: { status: 401, message: 'Sessão expirada.' },
  forbidden: { status: 403, message: 'Seu papel não tem acesso a este recurso.' },
  csrf_token_invalid: { status: 403, message: 'Token CSRF ausente ou inválido.' },
  own_registration: { status: 403, message: 'Ninguém decide sobre o próprio cadastro.' },
  driver_suspend_role_required: { status: 403, message: 'Só revisor_documentos ou dono podem suspender motorista.' },
  not_found: { status: 404, message: 'Caso ou contenção não encontrado(a).' },
  case_already_resolved: { status: 409, message: 'Este caso já foi resolvido.' },
  case_already_open: { status: 409, message: 'Já existe um caso não resolvido para este sujeito.' },
  hold_already_released: { status: 409, message: 'Esta contenção já foi liberada.' },
  idempotency_key_reused: { status: 409, message: 'Esta chave já foi usada com outro conteúdo.' },
  case_conflict: { status: 409, message: 'Outra pessoa já alterou este caso. Recarregue e tente novamente.' },
  resolution_not_applicable: { status: 409, message: 'Esta resolução não se aplica ao tipo de sujeito deste caso.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type AdminRiskErrorCode = keyof typeof ADMIN_RISK_ERRORS;

/**
 * Catálogo FECHADO dos `code` das REGRAS do antifraude (fase A3). Separado de `ADMIN_RISK_ERRORS`:
 * `validation_failed` tem mensagem própria, e os códigos de step-up são os mesmos de `FARE_ADMIN_ERRORS`
 * (mesmo mecanismo — senha + TOTP), que a fila de casos (A2) nunca precisou porque `resolve` não tem step-up.
 */
export const ADMIN_RISK_RULE_ERRORS = {
  validation_failed: { status: 400, message: 'Dados inválidos. Confira os parâmetros e a versão esperada.' },
  unauthorized: { status: 401, message: 'Sessão expirada.' },
  invalid_second_factor: { status: 401, message: 'Código inválido.' },
  forbidden: { status: 403, message: 'Seu papel não tem acesso a este recurso.' },
  csrf_token_invalid: { status: 403, message: 'Token CSRF ausente ou inválido.' },
  password_invalid: { status: 403, message: 'Senha atual incorreta.' },
  not_found: { status: 404, message: 'Regra não encontrada.' },
  config_conflict: { status: 409, message: 'Outra sessão salvou esta regra antes. Releia e tente de novo.' },
  step_up_required: { status: 409, message: 'Esta mudança liga uma contenção automática: confirme com sua senha e o código de duas etapas.' },
  enabled_requires_config: { status: 409, message: 'Para ligar esta regra, informe limiar e janela antes.' },
  hold_requires_duration: { status: 409, message: 'Para a ação "conter", informe por quantas horas a contenção dura.' },
  rejected_other: { status: 409, message: 'Alteração recusada pelo banco.' },
  two_factor_not_enrolled: { status: 409, message: 'Ative a verificação em duas etapas antes de alterar esta configuração.' },
  account_locked: { status: 429, message: 'Muitas tentativas com senha incorreta. Aguarde antes de tentar de novo.' },
  two_factor_locked: { status: 429, message: 'Muitas tentativas com código errado. Tente novamente mais tarde.' },
  two_factor_unavailable: { status: 503, message: 'Verificação em duas etapas indisponível. Contate o responsável técnico.' },
  unavailable: { status: 503, message: 'Serviço indisponível no momento.' },
} as const satisfies ErrorCatalog;

export type AdminRiskRuleErrorCode = keyof typeof ADMIN_RISK_RULE_ERRORS;

export type AdminPrivacyErrorCode = keyof typeof ADMIN_PRIVACY_ERRORS;
