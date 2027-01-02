/**
 * @vuumbora/domain — núcleo compartilhado (shared kernel).
 *
 * Só entra aqui o que é IGUAL para passageiro e motorista: identificadores, dinheiro,
 * localização e o status canônico da corrida (controlado pelo backend).
 * Regras de cada perfil ficam em `@vuumbora/domain/passenger` e `@vuumbora/domain/driver`
 * — um app nunca importa o subcaminho do outro (checado por scripts/check-boundaries.mjs).
 *
 * Sem React, sem React Native, sem I/O: apenas tipos e funções puras.
 */

/** Identificador opaco (UUID emitido pelo backend). O "brand" impede trocar TripId por UserId. */
export type Id<Tag extends string> = string & { readonly __brand: Tag };
export type UserId = Id<'User'>;
export type DriverId = Id<'Driver'>;
export type TripId = Id<'Trip'>;

/** Instante sempre com fuso explícito (ISO 8601 com offset, ex.: 2026-11-18T09:00:00-03:00). */
export type IsoDateTime = string & { readonly __brand: 'IsoDateTime' };

/** Dinheiro: centavos inteiros em BRL. Nunca float como fonte de verdade. */
export interface Money {
  readonly amountCents: number;
  readonly currency: 'BRL';
}

/**
 * Faixa — nunca o valor exato. Mesmo princípio de `ApproximatePlace` (ver `geo.ts`), para números:
 * usada quando um dado precisa aparecer ANTES de um compromisso (ex.: distância/duração da viagem
 * na oferta ao motorista, PP-12) sem revelar mais do que o necessário. `[min, max)`: o valor real
 * está entre os dois, nunca é igual a `max`.
 *
 * Chamado `NumericRange`, não `Range` (achado da conferência da Nova sobre a PP-12,
 * `docs/contratos/conferencia-pp12-nova.md`): `Range` é um tipo global do DOM (`lib.dom.d.ts`) — um
 * arquivo que compila com a lib DOM (ex. o painel admin) e esquece de importar este tipo pegaria o
 * do navegador, calado, em vez de um erro de compilação.
 */
export interface NumericRange {
  readonly min: number;
  readonly max: number;
}

/**
 * Origem do dado exibido. Todo dado de demonstração carrega `mock` até a tela —
 * a UI é obrigada a sinalizar (DESIGN_SYSTEM_MESTRE §9/§10).
 */
export type DataOrigin = 'mock' | 'real';

export interface Sourced<T> {
  readonly data: T;
  readonly origin: DataOrigin;
}

export interface GeoPoint {
  readonly latitude: number;
  readonly longitude: number;
  /** Precisão em metros, quando o SO informar. */
  readonly accuracyM?: number;
}

export interface Place {
  readonly label: string;
  readonly address: string;
  readonly point: GeoPoint;
  /** Bairro, quando conhecido — zona de tarifa (§5.1) e base de `ApproximatePlace` (ver `geo.ts`). */
  readonly neighborhood?: string;
}

/**
 * Status canônico da corrida no servidor. Transições são decididas pelo backend
 * (idempotência + auditoria); os apps apenas projetam este status em fases próprias.
 * Proposta inicial — a ser confirmada no contrato de backend (Etapa E).
 */
export type TripStatus =
  | 'requested'
  | 'searching_driver'
  | 'driver_assigned'
  | 'driver_en_route'
  | 'driver_arrived'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'failed';

/**
 * Transições de `TripStatus` no nível do servidor (quem pode cancelar o quê) — compartilhadas por
 * `./passenger` e `./driver`. Ver `trip-lifecycle.ts` para a regra completa e o porquê de morar aqui.
 */
export {
  TRIP_TRANSITIONS,
  canTransitionTrip,
  cancelTrip,
  isTripCancellable,
  transitionTrip,
} from './trip-lifecycle';
export type { CancelActor, TripTransitionResult } from './trip-lifecycle';

/** Código de embarque (plano D-12, decidido pelo dono em 22/11/2026): formato e quando o passageiro vê. */
export { isPickupCodeFormat, isPickupCodeVisible, PICKUP_CODE_LENGTH, PICKUP_CODE_VISIBLE_STATUSES } from './pickup-code';

/** Prazos e distâncias de produto da corrida (onda 4), num lugar só. */
export {
  DESTINATION_PROXIMITY_METERS,
  PASSENGER_NO_SHOW_WAIT_SECONDS,
  PICKUP_PROXIMITY_METERS,
  PICKUP_SERVER_SLACK_METERS,
  isAtPickup,
  RATING_WINDOW_DAYS,
  SLOW_DRIVER_SEARCH_SECONDS,
} from './ride-thresholds';

/** Localização aproximada (bairro + ponto arredondado) — decisão do dono em 22/11/2026. */
export { toApproximatePlace, toTripRange } from './geo';
export type { ApproximatePlace } from './geo';

/**
 * Tarifa. `computeFare` é o preço da COTAÇÃO (M4, G2: arredonda uma vez, no total); `calculateFare` é o simulador antigo do
 * dono (arredonda por linha, para a tabela fechar com as linhas visíveis). Preço ao passageiro sai só de `computeFare`.
 */
export { calculateFare, computeFare, resolvePlatformFeeTier, splitFare } from './fare';
export type { ComputeFareInput, FareComputation, FareRates, FareInput, FareBreakdown, PlatformFeeTier, DriverStanding, FareSplit } from './fare';

/** Área de serviço (M4, N7): polígono GeoJSON + caixa, ponto-no-polígono puro (sem PostGIS). */
export { assertValidPolygon, isPointInBoundingBox, isPointInPolygon, isPointInServiceArea } from './service-area';
export type { BoundingBox, GeoJsonLinearRing, GeoJsonPolygon, GeoJsonPosition, ServiceArea } from './service-area';

/** Cotação (M4, N8/N9): validade de 5 min e a trava da tarifa de teste. */
export { isFareVersionQuotable, isQuoteExpired, QUOTE_TTL_SECONDS, quoteExpiresAtMs } from './quote';
export type { FareVersionFlags } from './quote';

/** Polilinha codificada (precisão 5) — o `route.polyline` da cotação. */
export { decodePolyline, encodePolyline } from './polyline';

/** CPF: dígitos verificadores (etapa 2 do motorista; depois, pagamento). */
export { isValidCpf, normalizeCpf } from './cpf';

/** Pagamento (M6, `docs/contrato-pagamento.md` revisão 2): split (§5.2), situações de pagamento e
 * estorno (§5.1/§5.2) e livro-caixa (§6). */
export { calculatePaymentSplit } from './payment-split';
export type { PaymentSplit } from './payment-split';
export {
  canDispatchWithPayment,
  canTransitionPayment,
  canTransitionRefund,
  isPaymentTerminal,
  isRefundTerminal,
  PAYMENT_TRANSITIONS,
  REFUND_TRANSITIONS,
  transitionPayment,
  transitionRefund,
} from './payment-lifecycle';
export type { PaymentId, PaymentStatus, PaymentTransitionResult, RefundStatus, RefundTransitionResult } from './payment-lifecycle';
export {
  assembleLedgerJournal,
  buildAdjustmentJournal,
  buildEarningReleasedJournal,
  buildGatewayFeeJournal,
  buildLedgerLine,
  buildPaymentConfirmedJournal,
  buildPayoutFeeJournal,
  buildRefundAfterCompletionJournal,
  buildRefundBeforeCompletionJournal,
  buildSettlementJournal,
  buildTripCompletedJournal,
  buildWithdrawalFailedJournal,
  buildWithdrawalPaidJournal,
  buildWithdrawalRequestedJournal,
} from './ledger';
export type {
  AdjustmentFact,
  AdjustmentLineInput,
  EarningReleasedFact,
  GatewayFeeFact,
  LedgerAccount,
  LedgerJournalDraft,
  LedgerLine,
  PaymentConfirmedFact,
  PayoutFeeFact,
  RefundAfterCompletionFact,
  RefundAfterCompletionResult,
  RefundBeforeCompletionFact,
  SettlementFact,
  TripCompletedFact,
  TripCompletedResult,
  WithdrawalFailedFact,
  WithdrawalPaidFact,
  WithdrawalRequestedFact,
} from './ledger';

/** Carteira do motorista (§5.3/§5.4, §7.1/§7.3, §6.5): situações, `release_at` e os números da tela. */
export {
  canReleaseEarning,
  canTransitionWithdrawal,
  computeReleaseAt,
  computeWalletTotals,
  DRIVER_EARNING_TRANSITIONS,
  isWithdrawalTerminal,
  transitionWithdrawal,
  WITHDRAWAL_TRANSITIONS,
} from './wallet-lifecycle';
export type {
  AfterHoursReleaseRule,
  DriverEarningStatus,
  EndOfDayReleaseRule,
  ReleaseRule,
  WalletLedgerSums,
  WalletTotals,
  WeeklyReleaseRule,
  WithdrawalStatus,
  WithdrawalTransitionResult,
} from './wallet-lifecycle';
