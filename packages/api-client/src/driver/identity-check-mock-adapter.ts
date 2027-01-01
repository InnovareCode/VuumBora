/**
 * Mock da selfie de CONFERÊNCIA (`docs/contrato-foto-motorista.md`, 01/01/2027) — distinta do mock do cadastro
 * (`createMockDriverOnboarding`, que cobre `profile_photo` como documento comum). Uma instância = UMA conta de
 * motorista, mesmo padrão dos outros mocks do pacote.
 *
 * **Só existe pedido aberto por `control.request(reason)`** — nunca por iniciativa do motorista (o app real só vê o
 * pedido quando o servidor já abriu um, via `PUT /v1/driver/availability` recusando com `selfie_required`, ou a
 * `GET /v1/driver/availability` trazendo `reason: 'selfie_required'`). Sem pedido aberto, `requestUploadUrl` responde
 * `409 selfie_not_required` — é assim que a tela aprende a não oferecer a câmera sem checar antes.
 */
import type { Result } from '../index';
import { catalogError, NETWORK_FAILURE } from '../server-error';
import { failWith, succeed } from '../trip/result';
import {
  DRIVER_IDENTITY_CHECK_ERRORS,
  type DriverIdentityCheckErrorCode,
  type DriverIdentityCheckPort,
  type IdentityCheckUploadRequest,
  type IdentityCheckUploadTarget,
  type UploadSource,
} from './onboarding-types';

/** Mesmo teto do envio de documento (`DOCUMENT_URL_MAX_TTL_SECONDS`, `@vuumbora/domain/driver`) — não importado aqui para não acoplar as duas portas. */
const UPLOAD_URL_MAX_TTL_SECONDS = 300;
const MAX_SIZE_BYTES = 2 * 1024 * 1024;
const PROGRESS_STEPS = [0.25, 0.5, 0.75, 1] as const;

export type IdentityCheckReason = 'periodic' | 'passenger_report';

interface PendingCheck {
  readonly checkId: string;
  readonly reason: IdentityCheckReason;
  state: 'open' | 'pending_upload' | 'submitted';
  sizeBytes?: number;
  sha256?: string;
  uploadExpiresAtMs?: number;
  object?: { readonly sizeBytes: number; readonly sha256: string };
}

export interface MockDriverIdentityCheckOptions {
  readonly driverId?: string;
  /** Atraso entre os passos de progresso do envio, em ms. Padrão 0 (testes); o app pode usar ~250. */
  readonly uploadStepDelayMs?: number;
  readonly clock?: () => number;
}

export interface MockDriverIdentityCheckControl {
  readonly driverId: string;
  /** Abre um pedido (papel do SERVIDOR) — idempotente: um pedido já aberto devolve o mesmo `checkId`, sem trocar o motivo. */
  request(reason: IdentityCheckReason): string;
  /** O pedido aberto agora (ou já enviado, aguardando decisão), ou `null` sem nenhum. */
  current(): { readonly checkId: string; readonly reason: IdentityCheckReason; readonly state: PendingCheck['state'] } | null;
  /** A PRÓXIMA chamada de `requestUploadUrl`/`submit` falha com este código (uma vez). */
  failNext(code: DriverIdentityCheckErrorCode | 'network'): void;
  /** O PRÓXIMO `upload` falha: sem rede, URL vencida, ou chega corrompido (o `submit` responde `upload_missing`). */
  failNextUpload(kind: 'network' | 'expired_url' | 'corrupted'): void;
}

export interface MockDriverIdentityCheck {
  readonly port: DriverIdentityCheckPort;
  readonly control: MockDriverIdentityCheckControl;
}

function wait(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export function createMockDriverIdentityCheck(options: MockDriverIdentityCheckOptions = {}): MockDriverIdentityCheck {
  const driverId = options.driverId ?? `driver-${Math.random().toString(36).slice(2, 10)}`;
  const clock = options.clock ?? Date.now;
  const uploadStepDelayMs = options.uploadStepDelayMs ?? 0;

  let nextId = 1;
  let pending: PendingCheck | null = null;
  let forcedFailure: DriverIdentityCheckErrorCode | 'network' | undefined;
  let forcedUploadFailure: 'network' | 'expired_url' | 'corrupted' | undefined;

  const fail = (code: DriverIdentityCheckErrorCode) => failWith(catalogError(DRIVER_IDENTITY_CHECK_ERRORS, code));

  function begin(): { readonly ok: false; readonly error: ReturnType<typeof catalogError> } | undefined {
    const forced = forcedFailure;
    forcedFailure = undefined;
    if (forced === 'network') return failWith(NETWORK_FAILURE);
    if (forced !== undefined) return fail(forced);
    return undefined;
  }

  async function requestUploadUrl(input: IdentityCheckUploadRequest): Promise<Result<IdentityCheckUploadTarget>> {
    const forced = begin();
    if (forced) return forced;
    if (!pending || pending.state === 'submitted') return fail('selfie_not_required');
    if (typeof input?.sizeBytes !== 'number' || input.sizeBytes <= 0 || input.contentType !== 'image/jpeg') return fail('invalid_body');
    if (input.sizeBytes > MAX_SIZE_BYTES) return fail('file_too_large');
    const uploadExpiresAtMs = clock() + UPLOAD_URL_MAX_TTL_SECONDS * 1000;
    pending.state = 'pending_upload';
    pending.sizeBytes = input.sizeBytes;
    pending.sha256 = input.sha256;
    pending.uploadExpiresAtMs = uploadExpiresAtMs;
    return succeed({
      checkId: pending.checkId,
      uploadUrl: `https://mock-storage.invalid/driver-identity-checks/${encodeURIComponent(driverId)}/${encodeURIComponent(pending.checkId)}`,
      method: 'PUT',
      headers: { 'Content-Type': input.contentType, 'Content-Length': String(input.sizeBytes) },
      expiresAt: new Date(uploadExpiresAtMs).toISOString(),
    });
  }

  async function upload(target: IdentityCheckUploadTarget, source: UploadSource, onProgress?: (fraction: number) => void): Promise<Result<void>> {
    const forced = forcedUploadFailure;
    forcedUploadFailure = undefined;
    if (!source || typeof source.uri !== 'string' || source.uri.length === 0) return fail('invalid_body');
    if (forced === 'network') return failWith(NETWORK_FAILURE);
    if (!pending) return failWith({ kind: 'forbidden', code: 'upload_url_expired' });
    const expired =
      forced === 'expired_url' ||
      pending.checkId !== target.checkId ||
      pending.state !== 'pending_upload' ||
      (pending.uploadExpiresAtMs !== undefined && clock() > pending.uploadExpiresAtMs);
    if (expired) return failWith({ kind: 'forbidden', code: 'upload_url_expired' });
    for (const fraction of PROGRESS_STEPS) {
      await wait(uploadStepDelayMs);
      onProgress?.(fraction);
    }
    pending.object = { sizeBytes: pending.sizeBytes ?? 0, sha256: forced === 'corrupted' ? 'f'.repeat(64) : (pending.sha256 ?? '') };
    return succeed(undefined);
  }

  async function submit(checkId: string): Promise<Result<{ readonly status: 'submitted' }>> {
    const forced = begin();
    if (forced) return forced;
    if (!pending || pending.checkId !== checkId) return fail('not_found');
    if (pending.state === 'submitted') return succeed({ status: 'submitted' });
    if (pending.state !== 'pending_upload') return fail('not_found');
    if (!pending.object || pending.object.sizeBytes !== pending.sizeBytes || pending.object.sha256 !== pending.sha256) return fail('upload_missing');
    pending.state = 'submitted';
    return succeed({ status: 'submitted' });
  }

  const control: MockDriverIdentityCheckControl = {
    driverId,
    request(reason) {
      if (pending && pending.state !== 'submitted') return pending.checkId;
      const checkId = `idchk-${nextId++}`;
      pending = { checkId, reason, state: 'open' };
      return checkId;
    },
    current() {
      return pending ? { checkId: pending.checkId, reason: pending.reason, state: pending.state } : null;
    },
    failNext(code) {
      forcedFailure = code;
    },
    failNextUpload(kind) {
      forcedUploadFailure = kind;
    },
  };

  return { port: { requestUploadUrl, upload, submit }, control };
}
