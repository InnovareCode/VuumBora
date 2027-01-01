import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import type { SafetyAlertPort } from './safetyAlert';
import { SAFETY_ALERT_ROLES, type AdminSafetyAlertSummary } from './safetyAlertTypes';

/**
 * Mock EXPLÍCITO do quadro `ops.sos` (nunca fallback silencioso — ver `src/api/index.ts`). Sem servidor
 * real para esta porta na mesma máquina de dev, o painel ainda precisa de dado para construir a tela.
 *
 * Mesma régua de paginação por cursor do mock da fila de documentos (`documentReviewMock.ts#queue`):
 * cursor = `alertId` do último item da página anterior, `limit` padrão 20 teto 50.
 */

const HOUR = 60 * 60 * 1000;

interface MockAlert extends AdminSafetyAlertSummary {
  readonly createdAtMs: number;
}

function seedAlerts(nowMs: number): MockAlert[] {
  const agoMs = (hours: number) => nowMs - hours * HOUR;
  const base: ReadonlyArray<Omit<MockAlert, 'createdAt'>> = [
    {
      alertId: 'sos-1',
      tripId: '11111111-1111-4111-8111-111111111111',
      kind: 'sos',
      raisedByRole: 'passenger',
      raisedById: 'a1a1a1a1-0000-4000-8000-000000000001',
      point: { latitude: -5.805, longitude: -35.209 },
      createdAtMs: agoMs(0.05),
    },
    {
      alertId: 'sos-2',
      tripId: '33333333-3333-4333-8333-333333333333',
      kind: 'sos',
      raisedByRole: 'driver',
      raisedById: 'd3d3d3d3-0000-4000-8000-000000000003',
      // Sem ponto: o app não mandou coordenada no instante do alerta.
      createdAtMs: agoMs(2.3),
    },
    {
      // `driver_mismatch` (docs/contrato-foto-motorista.md): o passageiro avisou que quem chegou não
      // parece ser a pessoa da foto aprovada. Mesmo quadro do SOS; o selo é que muda.
      alertId: 'sos-3',
      tripId: '44444444-4444-4444-8444-444444444444',
      kind: 'driver_mismatch',
      raisedByRole: 'passenger',
      raisedById: 'a4a4a4a4-0000-4000-8000-000000000004',
      point: { latitude: -5.795, longitude: -35.205 },
      createdAtMs: agoMs(1.2),
    },
    {
      alertId: 'sos-4',
      tripId: '22222222-2222-4222-8222-222222222222',
      kind: 'sos',
      raisedByRole: 'passenger',
      raisedById: 'a2a2a2a2-0000-4000-8000-000000000002',
      point: { latitude: -5.79, longitude: -35.211 },
      createdAtMs: agoMs(26),
    },
  ];
  return base.map((item) => ({ ...item, createdAt: new Date(item.createdAtMs).toISOString() }));
}

export interface MockSafetyAlertOptions {
  /** Papel de quem chama, lido a CADA chamada — o 403 por papel aparece igual ao do servidor. */
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
}

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const INVALID_CURSOR: ApiError = { kind: 'unknown', message: 'Cursor de paginação inválido.' };

export function createMockSafetyAlertAdapter(options: MockSafetyAlertOptions): SafetyAlertPort {
  const now = options.now ?? (() => Date.now());
  const alerts = seedAlerts(now()).sort((a, b) => b.createdAtMs - a.createdAtMs || b.alertId.localeCompare(a.alertId));

  function denied(): boolean {
    return !SAFETY_ALERT_ROLES.includes((options.role() ?? 'suporte') as AdminRole);
  }

  return {
    async list(input = {}) {
      if (denied()) return { ok: false, error: FORBIDDEN };
      const limit = Math.min(input.limit && input.limit > 0 ? input.limit : 20, 50);

      let start = 0;
      if (input.cursor !== undefined) {
        const at = alerts.findIndex((item) => item.alertId === input.cursor);
        if (at === -1) return { ok: false, error: INVALID_CURSOR };
        start = at + 1;
      }
      const page = alerts.slice(start, start + limit);
      const items: AdminSafetyAlertSummary[] = page.map(({ createdAtMs, ...item }) => item);
      const last = page.at(-1);
      const hasMore = start + limit < alerts.length;
      const result: Result<{ items: readonly AdminSafetyAlertSummary[]; nextCursor?: string }> = {
        ok: true,
        data: { items, ...(hasMore && last ? { nextCursor: last.alertId } : {}) },
        origin: 'mock',
      };
      return result;
    },
  };
}
