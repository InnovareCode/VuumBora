import type { ApiError, Result } from './result';
import type { AdminRole } from './types';
import type { IdentityCheckPort } from './identityCheck';
import {
  IDENTITY_CHECK_ROLES,
  type AdminIdentityCheckSummary,
  type IdentityCheckDecisionResult,
  type IdentityCheckReason,
  type IdentityCheckViewResult,
  type IdentityDecision,
} from './identityCheckTypes';

/**
 * Mock EXPLÍCITO da conferência de selfie (nunca fallback silencioso — ver `src/api/index.ts`). Regras,
 * do contrato (`docs/contrato-foto-motorista.md`, "Painel"):
 *
 * - papel fora de `IDENTITY_CHECK_ROLES` → `403 forbidden` em TODAS as rotas, antes de tudo. O papel é
 *   lido A CADA chamada (`role()`), não fixado na criação — mesmo padrão do mock de documentos;
 * - a fila só traz quem espera conferência, `passenger_report` sempre antes, depois a mais antiga;
 * - `view` registra a visualização (`onAudit`) ANTES de devolver as URLs (N5), igual ao documento;
 * - decidir uma conferência já decidida com OUTRA resposta é `409 invalid_transition`; a MESMA chave de
 *   idempotência com o mesmo corpo devolve a MESMA resposta.
 *
 * Independente do mock de documentos (`documentReviewMock.ts`) de propósito: o contrato desta fatia não
 * depende do estado do motorista na fila de documentos, só da selfie em si.
 */

export interface MockIdentityAuditEntry {
  readonly action: 'identity_check.view' | 'identity_check.decide';
  readonly checkId: string;
  readonly actorRole: AdminRole;
  readonly atMs: number;
}

export interface MockIdentityCheckOptions {
  readonly role: () => AdminRole | null | undefined;
  readonly now?: () => number;
  /** Latência fingida, para a tela mostrar o carregando. Padrão 300 ms. */
  readonly delayMs?: number;
  readonly onAudit?: (entry: MockIdentityAuditEntry) => void;
}

interface MockIdentityCheck {
  readonly checkId: string;
  readonly driverId: string;
  readonly driverName: string;
  readonly reason: IdentityCheckReason;
  readonly submittedAtMs: number;
  /** `undefined` = ainda pendente. */
  decision?: IdentityDecision;
}

const VIEW_URL_TTL_MS = 300_000;
const HOUR = 60 * 60 * 1000;

const FORBIDDEN: ApiError = { kind: 'forbidden' };
const NOT_FOUND: ApiError = { kind: 'not_found' };

function failWith<T>(error: ApiError): Result<T> {
  return { ok: false, error };
}

function succeed<T>(data: T): Result<T> {
  return { ok: true, data, origin: 'mock' };
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[char] ?? char);
}

/**
 * "Foto" fictícia em `data:` (mesmo truque de `documentReviewMock.ts#placeholderDocument`; a CSP do
 * painel já aceita `data:` em `img-src`). `label` diferencia a selfie da foto aprovada na tela.
 */
function placeholderPhoto(label: string, driverName: string, tone: 'selfie' | 'approved'): string {
  const fill = tone === 'selfie' ? 'steelblue' : 'seagreen';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480">` +
    `<rect width="480" height="480" rx="24" fill="${fill}"/>` +
    `<circle cx="240" cy="190" r="70" fill="whitesmoke"/>` +
    `<path d="M110 400c0-80 58-130 130-130s130 50 130 130" fill="whitesmoke"/>` +
    `<text x="240" y="440" font-family="sans-serif" font-size="26" font-weight="700" fill="white" text-anchor="middle">${escapeXml(label)}</text>` +
    `<text x="240" y="40" font-family="sans-serif" font-size="18" fill="white" text-anchor="middle">${escapeXml(driverName)} — modo demonstração</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function createMockIdentityCheckAdapter(options: MockIdentityCheckOptions): IdentityCheckPort {
  const now = options.now ?? (() => Date.now());
  const latency = options.delayMs ?? 300;
  const checks = new Map<string, MockIdentityCheck>();
  const decisions = new Map<string, { readonly key: string; readonly fingerprint: string; readonly response: IdentityCheckDecisionResult }>();

  seed(now(), checks);

  function currentRole(): AdminRole | undefined {
    const role = options.role();
    return role && IDENTITY_CHECK_ROLES.includes(role) ? role : undefined;
  }

  function audit(action: MockIdentityAuditEntry['action'], checkId: string, actorRole: AdminRole): void {
    options.onAudit?.({ action, checkId, actorRole, atMs: now() });
  }

  function pendingSorted(): MockIdentityCheck[] {
    return [...checks.values()]
      .filter((check) => check.decision === undefined)
      .sort((a, b) => {
        if (a.reason !== b.reason) return a.reason === 'passenger_report' ? -1 : 1;
        return a.submittedAtMs - b.submittedAtMs || a.checkId.localeCompare(b.checkId);
      });
  }

  return {
    async list() {
      await delay(latency);
      if (!currentRole()) return failWith(FORBIDDEN);
      const items = pendingSorted()
        .slice(0, 50)
        .map(
          (check): AdminIdentityCheckSummary => ({
            checkId: check.checkId,
            driverId: check.driverId,
            driverName: check.driverName,
            reason: check.reason,
            submittedAt: iso(check.submittedAtMs),
          }),
        );
      return succeed({ items });
    },

    async view(checkId) {
      await delay(latency);
      const role = currentRole();
      if (!role) return failWith(FORBIDDEN);
      const check = checks.get(checkId);
      if (!check) return failWith(NOT_FOUND);
      audit('identity_check.view', check.checkId, role); // N5: a trilha antes das URLs
      const result: IdentityCheckViewResult = {
        selfieUrl: placeholderPhoto('SELFIE DE CONFERÊNCIA', check.driverName, 'selfie'),
        photoUrl: placeholderPhoto('FOTO APROVADA', check.driverName, 'approved'),
        expiresAt: iso(now() + VIEW_URL_TTL_MS),
      };
      return succeed(result);
    },

    async decide(checkId, decision, idempotencyKey) {
      await delay(latency);
      const role = currentRole();
      if (!role) return failWith(FORBIDDEN);
      if (!idempotencyKey) return failWith({ kind: 'unknown', message: 'Informe o cabeçalho Idempotency-Key.' });
      const check = checks.get(checkId);
      if (!check) return failWith(NOT_FOUND);

      const fingerprint = JSON.stringify({ checkId, decision });
      const previous = decisions.get(checkId);
      if (previous && previous.key === idempotencyKey) {
        return previous.fingerprint === fingerprint ? succeed(previous.response) : failWith({ kind: 'conflict', reason: 'idempotency_key_reused' });
      }
      if (check.decision !== undefined) return failWith({ kind: 'conflict', reason: 'invalid_transition' });

      check.decision = decision;
      audit('identity_check.decide', check.checkId, role);
      const response: IdentityCheckDecisionResult = { checkId: check.checkId, decision };
      decisions.set(checkId, { key: idempotencyKey, fingerprint, response });
      return succeed(response);
    },
  };
}

function seed(nowMs: number, checks: Map<string, MockIdentityCheck>): void {
  const agoMs = (hours: number) => nowMs - hours * HOUR;
  const add = (checkId: string, driverId: string, driverName: string, reason: IdentityCheckReason, submittedAgoHours: number) => {
    checks.set(checkId, { checkId, driverId, driverName, reason, submittedAtMs: agoMs(submittedAgoHours) });
  };
  // Aviso de passageiro: aparece PRIMEIRO na fila mesmo sendo mais nova que a de rotina.
  add('check-1', 'demo-ana', 'Ana Exemplo', 'passenger_report', 0.5);
  add('check-2', 'demo-bruno', 'Bruno Exemplo', 'periodic', 20);
}
