import {
  BACKUP_ERROR_CODES,
  BACKUP_MISSING_KEYS,
  type BackupErrorCode,
  type BackupFile,
  type BackupKeyReveal,
  type BackupMissingKey,
  type BackupOverview,
  type BackupPage,
  type BackupRequest,
  type BackupRun,
} from './backupTypes';

/** Validação das respostas de backup — mesmo padrão autocontido e FALHA FECHADA de `integrationsResponses.ts`. */

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

type Obj = Readonly<Record<string, unknown>>;

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });

function isRecord(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function typeOf(value: unknown): string {
  if (value === undefined) return 'ausente';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'lista';
  if (value === '') return 'texto vazio';
  return typeof value === 'string' ? 'texto' : typeof value;
}

function requireObject(raw: unknown, what: string): Parsed<Obj> {
  return isRecord(raw) ? ok(raw) : fail(`${what}: esperado objeto, veio ${typeOf(raw)}`);
}

function text(source: Obj, name: string): Parsed<string> {
  const value = source[name];
  return typeof value === 'string' && value.length > 0 ? ok(value) : fail(`campo "${name}": esperado texto, veio ${typeOf(value)}`);
}

function nullableText(source: Obj, name: string): Parsed<string | null> {
  const value = source[name];
  if (value === null || value === undefined) return ok(null);
  return typeof value === 'string' ? ok(value) : fail(`campo "${name}": esperado texto ou null, veio ${typeOf(value)}`);
}

function nullableNumber(source: Obj, name: string): Parsed<number | null> {
  const value = source[name];
  if (value === null || value === undefined) return ok(null);
  return typeof value === 'number' && Number.isFinite(value) ? ok(value) : fail(`campo "${name}": esperado número ou null, veio ${typeOf(value)}`);
}

function finiteNumber(source: Obj, name: string): Parsed<number> {
  const value = source[name];
  return typeof value === 'number' && Number.isFinite(value) ? ok(value) : fail(`campo "${name}": esperado número, veio ${typeOf(value)}`);
}

function bool(source: Obj, name: string): Parsed<boolean> {
  const value = source[name];
  return typeof value === 'boolean' ? ok(value) : fail(`campo "${name}": esperado booleano, veio ${typeOf(value)}`);
}

function nullableErrorCode(source: Obj, name: string): Parsed<BackupErrorCode | null> {
  const value = source[name];
  if (value === null || value === undefined) return ok(null);
  // Código desconhecido não é "fora do contrato" — o servidor pode acrescentar um novo; cai em `unknown` (falha fechada no TEXTO, não no parser).
  return typeof value === 'string' ? ok((BACKUP_ERROR_CODES as readonly string[]).includes(value) ? (value as BackupErrorCode) : 'unknown') : fail(`campo "${name}": esperado texto ou null, veio ${typeOf(value)}`);
}

export function parseBackupRunResponse(raw: unknown): Parsed<BackupRun> {
  const body = requireObject(raw, 'execução de backup');
  if (!body.ok) return body;

  const id = text(body.value, 'id');
  if (!id.ok) return fail(`execução de backup: ${id.reason}`);
  const kindRaw = body.value['kind'];
  if (kindRaw !== 'copy' && kindRaw !== 'verify') return fail(`execução de backup: campo "kind": esperado "copy" ou "verify", veio ${typeOf(kindRaw)}`);
  const triggerRaw = body.value['trigger'];
  if (triggerRaw !== 'scheduled' && triggerRaw !== 'manual' && triggerRaw !== 'legacy') {
    return fail(`execução de backup: campo "trigger": valor desconhecido (${typeOf(triggerRaw)})`);
  }
  const statusRaw = body.value['status'];
  if (statusRaw !== 'running' && statusRaw !== 'success' && statusRaw !== 'failed') {
    return fail(`execução de backup: campo "status": valor desconhecido (${typeOf(statusRaw)})`);
  }
  const startedAt = text(body.value, 'startedAt');
  if (!startedAt.ok) return fail(`execução de backup: ${startedAt.reason}`);
  const finishedAt = nullableText(body.value, 'finishedAt');
  if (!finishedAt.ok) return fail(`execução de backup: ${finishedAt.reason}`);
  const sizeBytes = nullableNumber(body.value, 'sizeBytes');
  if (!sizeBytes.ok) return fail(`execução de backup: ${sizeBytes.reason}`);
  const tablesCount = nullableNumber(body.value, 'tablesCount');
  if (!tablesCount.ok) return fail(`execução de backup: ${tablesCount.reason}`);
  const documentsCount = nullableNumber(body.value, 'documentsCount');
  if (!documentsCount.ok) return fail(`execução de backup: ${documentsCount.reason}`);
  const fileName = nullableText(body.value, 'fileName');
  if (!fileName.ok) return fail(`execução de backup: ${fileName.reason}`);
  const keyFingerprint = nullableText(body.value, 'keyFingerprint');
  if (!keyFingerprint.ok) return fail(`execução de backup: ${keyFingerprint.reason}`);
  const errorCode = nullableErrorCode(body.value, 'errorCode');
  if (!errorCode.ok) return fail(`execução de backup: ${errorCode.reason}`);
  const errorDetail = nullableText(body.value, 'errorDetail');
  if (!errorDetail.ok) return fail(`execução de backup: ${errorDetail.reason}`);

  return ok({
    id: id.value,
    kind: kindRaw,
    trigger: triggerRaw,
    status: statusRaw,
    startedAt: startedAt.value,
    finishedAt: finishedAt.value,
    sizeBytes: sizeBytes.value,
    tablesCount: tablesCount.value,
    documentsCount: documentsCount.value,
    fileName: fileName.value,
    keyFingerprint: keyFingerprint.value,
    errorCode: errorCode.value,
    errorDetail: errorDetail.value,
  });
}

export function parseBackupFileResponse(raw: unknown): Parsed<BackupFile> {
  const body = requireObject(raw, 'cópia no Drive');
  if (!body.ok) return body;

  const id = text(body.value, 'id');
  if (!id.ok) return fail(`cópia no Drive: ${id.reason}`);
  const name = text(body.value, 'name');
  if (!name.ok) return fail(`cópia no Drive: ${name.reason}`);
  const createdAt = text(body.value, 'createdAt');
  if (!createdAt.ok) return fail(`cópia no Drive: ${createdAt.reason}`);
  const sizeBytes = nullableNumber(body.value, 'sizeBytes');
  if (!sizeBytes.ok) return fail(`cópia no Drive: ${sizeBytes.reason}`);
  const keyFingerprint = nullableText(body.value, 'keyFingerprint');
  if (!keyFingerprint.ok) return fail(`cópia no Drive: ${keyFingerprint.reason}`);
  const opensWithCurrentKey = bool(body.value, 'opensWithCurrentKey');
  if (!opensWithCurrentKey.ok) return fail(`cópia no Drive: ${opensWithCurrentKey.reason}`);
  const driveUrl = text(body.value, 'driveUrl');
  if (!driveUrl.ok) return fail(`cópia no Drive: ${driveUrl.reason}`);

  return ok({
    id: id.value,
    name: name.value,
    createdAt: createdAt.value,
    sizeBytes: sizeBytes.value,
    keyFingerprint: keyFingerprint.value,
    opensWithCurrentKey: opensWithCurrentKey.value,
    driveUrl: driveUrl.value,
  });
}

export function parseBackupRequestResponse(raw: unknown): Parsed<BackupRequest> {
  const body = requireObject(raw, 'pedido de backup');
  if (!body.ok) return body;

  const id = text(body.value, 'id');
  if (!id.ok) return fail(`pedido de backup: ${id.reason}`);
  const kind = text(body.value, 'kind');
  if (!kind.ok) return fail(`pedido de backup: ${kind.reason}`);
  const statusRaw = body.value['status'];
  if (statusRaw !== 'queued' && statusRaw !== 'running' && statusRaw !== 'done' && statusRaw !== 'failed') {
    return fail(`pedido de backup: campo "status": valor desconhecido (${typeOf(statusRaw)})`);
  }
  const errorCode = nullableErrorCode(body.value, 'errorCode');
  if (!errorCode.ok) return fail(`pedido de backup: ${errorCode.reason}`);
  const resultRaw = body.value['result'];
  if (resultRaw !== null && resultRaw !== undefined && !isRecord(resultRaw)) {
    return fail(`pedido de backup: campo "result": esperado objeto ou null, veio ${typeOf(resultRaw)}`);
  }

  return ok({
    id: id.value,
    kind: kind.value,
    status: statusRaw,
    errorCode: errorCode.value,
    result: isRecord(resultRaw) ? resultRaw : null,
  });
}

export function parseBackupOverviewResponse(raw: unknown): Parsed<BackupOverview> {
  const body = requireObject(raw, 'visão geral do backup');
  if (!body.ok) return body;

  const healthRaw = body.value['health'];
  if (healthRaw !== 'ok' && healthRaw !== 'late' && healthRaw !== 'never' && healthRaw !== 'off' && healthRaw !== 'service_down') {
    return fail(`visão geral do backup: campo "health": valor desconhecido (${typeOf(healthRaw)})`);
  }

  const serviceObj = requireObject(body.value['service'], 'visão geral do backup: campo "service"');
  if (!serviceObj.ok) return serviceObj;
  const online = bool(serviceObj.value, 'online');
  if (!online.ok) return fail(`visão geral do backup: service.${online.reason}`);
  const lastSeenAt = nullableText(serviceObj.value, 'lastSeenAt');
  if (!lastSeenAt.ok) return fail(`visão geral do backup: service.${lastSeenAt.reason}`);
  const documentsAvailable = bool(serviceObj.value, 'documentsAvailable');
  if (!documentsAvailable.ok) return fail(`visão geral do backup: service.${documentsAvailable.reason}`);
  const legacyActive = bool(serviceObj.value, 'legacyActive');
  if (!legacyActive.ok) return fail(`visão geral do backup: service.${legacyActive.reason}`);

  const scheduleObj = requireObject(body.value['schedule'], 'visão geral do backup: campo "schedule"');
  if (!scheduleObj.ok) return scheduleObj;
  const enabled = bool(scheduleObj.value, 'enabled');
  if (!enabled.ok) return fail(`visão geral do backup: schedule.${enabled.reason}`);
  const hourLocal = finiteNumber(scheduleObj.value, 'hourLocal');
  if (!hourLocal.ok) return fail(`visão geral do backup: schedule.${hourLocal.reason}`);
  const retentionDays = finiteNumber(scheduleObj.value, 'retentionDays');
  if (!retentionDays.ok) return fail(`visão geral do backup: schedule.${retentionDays.reason}`);
  const alertAfterHours = finiteNumber(scheduleObj.value, 'alertAfterHours');
  if (!alertAfterHours.ok) return fail(`visão geral do backup: schedule.${alertAfterHours.reason}`);
  const includeDocuments = bool(scheduleObj.value, 'includeDocuments');
  if (!includeDocuments.ok) return fail(`visão geral do backup: schedule.${includeDocuments.reason}`);
  const nextRunAt = nullableText(scheduleObj.value, 'nextRunAt');
  if (!nextRunAt.ok) return fail(`visão geral do backup: schedule.${nextRunAt.reason}`);

  const googleObj = requireObject(body.value['google'], 'visão geral do backup: campo "google"');
  if (!googleObj.ok) return googleObj;
  const clientId = nullableText(googleObj.value, 'clientId');
  if (!clientId.ok) return fail(`visão geral do backup: google.${clientId.reason}`);
  const hasClientSecret = bool(googleObj.value, 'hasClientSecret');
  if (!hasClientSecret.ok) return fail(`visão geral do backup: google.${hasClientSecret.reason}`);
  const redirectUri = text(googleObj.value, 'redirectUri');
  if (!redirectUri.ok) return fail(`visão geral do backup: google.${redirectUri.reason}`);
  const googleStatusRaw = googleObj.value['status'];
  if (googleStatusRaw !== 'disconnected' && googleStatusRaw !== 'connected' && googleStatusRaw !== 'revoked') {
    return fail(`visão geral do backup: google.status: valor desconhecido (${typeOf(googleStatusRaw)})`);
  }
  const email = nullableText(googleObj.value, 'email');
  if (!email.ok) return fail(`visão geral do backup: google.${email.reason}`);
  const connectedAt = nullableText(googleObj.value, 'connectedAt');
  if (!connectedAt.ok) return fail(`visão geral do backup: google.${connectedAt.reason}`);

  const keyObj = requireObject(body.value['key'], 'visão geral do backup: campo "key"');
  if (!keyObj.ok) return keyObj;
  const fingerprint = nullableText(keyObj.value, 'fingerprint');
  if (!fingerprint.ok) return fail(`visão geral do backup: key.${fingerprint.reason}`);
  const keyCreatedAt = nullableText(keyObj.value, 'createdAt');
  if (!keyCreatedAt.ok) return fail(`visão geral do backup: key.${keyCreatedAt.reason}`);
  const needsNewKey = bool(keyObj.value, 'needsNewKey');
  if (!needsNewKey.ok) return fail(`visão geral do backup: key.${needsNewKey.reason}`);

  const lastSuccessRaw = body.value['lastSuccess'];
  let lastSuccess: BackupRun | null = null;
  if (lastSuccessRaw !== null && lastSuccessRaw !== undefined) {
    const parsed = parseBackupRunResponse(lastSuccessRaw);
    if (!parsed.ok) return fail(`visão geral do backup: lastSuccess.${parsed.reason}`);
    lastSuccess = parsed.value;
  }
  const lastVerifyRaw = body.value['lastVerify'];
  let lastVerify: BackupRun | null = null;
  if (lastVerifyRaw !== null && lastVerifyRaw !== undefined) {
    const parsed = parseBackupRunResponse(lastVerifyRaw);
    if (!parsed.ok) return fail(`visão geral do backup: lastVerify.${parsed.reason}`);
    lastVerify = parsed.value;
  }

  const openRequestsRaw = body.value['openRequests'];
  if (!Array.isArray(openRequestsRaw)) return fail(`visão geral do backup: campo "openRequests": esperado lista, veio ${typeOf(openRequestsRaw)}`);
  const openRequests: BackupRequest[] = [];
  for (const item of openRequestsRaw) {
    const parsed = parseBackupRequestResponse(item);
    if (!parsed.ok) return fail(`visão geral do backup: openRequests.${parsed.reason}`);
    openRequests.push(parsed.value);
  }

  const missingRaw = body.value['missing'];
  if (!Array.isArray(missingRaw) || !missingRaw.every((item): item is BackupMissingKey => (BACKUP_MISSING_KEYS as readonly string[]).includes(item as string))) {
    return fail(`visão geral do backup: campo "missing": esperado lista de textos conhecidos, veio ${typeOf(missingRaw)}`);
  }

  return ok({
    health: healthRaw,
    service: { online: online.value, lastSeenAt: lastSeenAt.value, documentsAvailable: documentsAvailable.value, legacyActive: legacyActive.value },
    schedule: {
      enabled: enabled.value,
      hourLocal: hourLocal.value,
      retentionDays: retentionDays.value,
      alertAfterHours: alertAfterHours.value,
      includeDocuments: includeDocuments.value,
      nextRunAt: nextRunAt.value,
    },
    google: {
      clientId: clientId.value,
      hasClientSecret: hasClientSecret.value,
      redirectUri: redirectUri.value,
      status: googleStatusRaw,
      email: email.value,
      connectedAt: connectedAt.value,
    },
    key: { fingerprint: fingerprint.value, createdAt: keyCreatedAt.value, needsNewKey: needsNewKey.value },
    lastSuccess,
    lastVerify,
    openRequests,
    missing: missingRaw,
  });
}

function parsePage<T>(raw: unknown, what: string, parseItem: (item: unknown) => Parsed<T>): Parsed<BackupPage<T>> {
  const body = requireObject(raw, what);
  if (!body.ok) return body;

  const itemsRaw = body.value['items'];
  if (!Array.isArray(itemsRaw)) return fail(`${what}: campo "items": esperado lista, veio ${typeOf(itemsRaw)}`);
  const items: T[] = [];
  for (const item of itemsRaw) {
    const parsed = parseItem(item);
    if (!parsed.ok) return fail(`${what}: items.${parsed.reason}`);
    items.push(parsed.value);
  }
  const page = finiteNumber(body.value, 'page');
  if (!page.ok) return fail(`${what}: ${page.reason}`);
  const pageSize = finiteNumber(body.value, 'pageSize');
  if (!pageSize.ok) return fail(`${what}: ${pageSize.reason}`);
  const total = finiteNumber(body.value, 'total');
  if (!total.ok) return fail(`${what}: ${total.reason}`);

  return ok({ items, page: page.value, pageSize: pageSize.value, total: total.value });
}

export function parseBackupRunPageResponse(raw: unknown): Parsed<BackupPage<BackupRun>> {
  return parsePage(raw, 'lista de execuções de backup', parseBackupRunResponse);
}

export function parseBackupFilePageResponse(raw: unknown): Parsed<BackupPage<BackupFile>> {
  return parsePage(raw, 'lista de cópias no Drive', parseBackupFileResponse);
}

export function parseBackupKeyRevealResponse(raw: unknown): Parsed<BackupKeyReveal> {
  const body = requireObject(raw, 'chave de backup');
  if (!body.ok) return body;

  const key = text(body.value, 'key');
  if (!key.ok) return fail(`chave de backup: ${key.reason}`);
  const fingerprint = text(body.value, 'fingerprint');
  if (!fingerprint.ok) return fail(`chave de backup: ${fingerprint.reason}`);
  const createdAt = text(body.value, 'createdAt');
  if (!createdAt.ok) return fail(`chave de backup: ${createdAt.reason}`);
  const fileName = text(body.value, 'fileName');
  if (!fileName.ok) return fail(`chave de backup: ${fileName.reason}`);
  const fileText = text(body.value, 'fileText');
  if (!fileText.ok) return fail(`chave de backup: ${fileText.reason}`);

  return ok({ key: key.value, fingerprint: fingerprint.value, createdAt: createdAt.value, fileName: fileName.value, fileText: fileText.value });
}

export function parseGoogleStartResponse(raw: unknown): Parsed<{ readonly url: string }> {
  const body = requireObject(raw, 'início da conexão com o Google');
  if (!body.ok) return body;
  const url = text(body.value, 'url');
  if (!url.ok) return fail(`início da conexão com o Google: ${url.reason}`);
  return ok({ url: url.value });
}
