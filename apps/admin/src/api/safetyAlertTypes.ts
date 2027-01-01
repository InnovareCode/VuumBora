import { ADMIN_TRIP_ROLES } from './adminTripTypes';

/**
 * Quadro `ops.sos` (§8/C15) — `GET /v1/admin/safety-alerts?cursor&limit`
 * (`apps/api/src/trips/admin-route.ts` + `admin-service.ts#listSafetyAlertsForAdminPanel`).
 *
 * ESPELHO manual do que a rota devolve de verdade, mesmo motivo de não importar
 * `@vuumbora/api-client/admin` em runtime que `adminTripTypes.ts`/`documentReviewTypes.ts` já documentam
 * (Dockerfile/COPY). Mesmo `preHandler` (`requireTripOpsAccess`) do arquivo de rota de corridas — por
 * isso o papel é literalmente o MESMO array (`ADMIN_TRIP_ROLES`), não uma coincidência de valores.
 *
 *   GET /v1/admin/safety-alerts?cursor&limit [dono/operacao] → { items, nextCursor? }
 *
 * Mais recente primeiro (o servidor ordena; esta tela nunca reordena). `trip_safety_alerts` é
 * `append-only` e cresce sem teto — por isso cursor, nunca "tudo de uma vez" (mesmo motivo da fila
 * de documentos).
 */

export const SAFETY_ALERT_ROLES = ADMIN_TRIP_ROLES;

export const SAFETY_ALERT_RAISED_BY_ROLES = ['passenger', 'driver'] as const;
export type SafetyAlertRaisedByRole = (typeof SAFETY_ALERT_RAISED_BY_ROLES)[number];

/**
 * `kind` (docs/contrato-foto-motorista.md, "Painel"): `driver_mismatch` é o aviso do passageiro de que
 * quem chegou não parece ser a pessoa da foto aprovada — mesmo quadro do SOS porque os dois exigem
 * atenção imediata da operação, não a fila de conferência (que tem prazo).
 */
export const SAFETY_ALERT_KINDS = ['sos', 'driver_mismatch'] as const;
export type SafetyAlertKind = (typeof SAFETY_ALERT_KINDS)[number];

export interface SafetyAlertPoint {
  readonly latitude: number;
  readonly longitude: number;
}

/** Item da lista. `point` ausente quando o app não mandou coordenada no instante do alerta. */
export interface AdminSafetyAlertSummary {
  readonly alertId: string;
  readonly tripId: string;
  readonly kind: SafetyAlertKind;
  readonly raisedByRole: SafetyAlertRaisedByRole;
  readonly raisedById: string;
  readonly point?: SafetyAlertPoint;
  /** ISO 8601 — quando o alerta chegou ao servidor. */
  readonly createdAt: string;
}

/** `cursor`: string opaca da própria resposta anterior. `limit`: padrão 20, teto 50 (servidor). */
export interface SafetyAlertListInput {
  readonly cursor?: string;
  readonly limit?: number;
}

export interface SafetyAlertListPage {
  readonly items: readonly AdminSafetyAlertSummary[];
  readonly nextCursor?: string;
}
