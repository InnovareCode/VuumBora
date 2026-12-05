import {
  RISK_CASE_PRIORITIES,
  RISK_CASE_RESOLUTIONS,
  RISK_CASE_STATUSES,
  RISK_HOLD_KINDS,
  RISK_HOLD_RELEASE_REASONS,
  RISK_RULE_ACTIONS,
  RISK_RULE_CODES,
  RISK_SUBJECT_KINDS,
  type RiskCaseDetail,
  type RiskCaseHold,
  type RiskCaseQueueItem,
  type RiskCaseQueueResult,
  type RiskCaseSignal,
  type RiskCaseSubject,
  type ResolveRiskCaseResult,
  type RiskRule,
  type OpenRiskCaseResult,
  type AssignRiskCaseResult,
  type ReleaseRiskHoldResult,
} from './riskTypes';

/** Validação das respostas dos casos do antifraude — mesmo padrão autocontido e FALHA FECHADA de `privacyResponses.ts`. */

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
  if (value === null) return ok(null);
  return typeof value === 'string' ? ok(value) : fail(`campo "${name}": esperado texto ou null, veio ${typeOf(value)}`);
}

function nonNegativeInt(source: Obj, name: string): Parsed<number> {
  const value = source[name];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? ok(value) : fail(`campo "${name}": esperado inteiro não-negativo, veio ${typeOf(value)}`);
}

function nullablePositiveInt(source: Obj, name: string): Parsed<number | null> {
  const value = source[name];
  if (value === null) return ok(null);
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? ok(value) : fail(`campo "${name}": esperado inteiro positivo ou null, veio ${typeOf(value)}`);
}

function boolField(source: Obj, name: string): Parsed<boolean> {
  const value = source[name];
  return typeof value === 'boolean' ? ok(value) : fail(`campo "${name}": esperado booleano, veio ${typeOf(value)}`);
}

function finiteNumber(source: Obj, name: string): Parsed<number> {
  const value = source[name];
  return typeof value === 'number' && Number.isFinite(value) ? ok(value) : fail(`campo "${name}": esperado número, veio ${typeOf(value)}`);
}

function oneOf<T extends string>(source: Obj, name: string, allowed: readonly T[]): Parsed<T> {
  const value = source[name];
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? ok(value as T) : fail(`campo "${name}": esperado um de ${allowed.join('/')}, veio ${typeOf(value)}`);
}

function nullableOneOf<T extends string>(source: Obj, name: string, allowed: readonly T[]): Parsed<T | null> {
  const value = source[name];
  if (value === null) return ok(null);
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? ok(value as T) : fail(`campo "${name}": esperado um de ${allowed.join('/')} ou null, veio ${typeOf(value)}`);
}

/** `evidence` é um JSONB de referências/contagens — aqui só confere que é objeto (regra de CONTEÚDO é do servidor). */
function unknownRecord(source: Obj, name: string): Parsed<Readonly<Record<string, unknown>>> {
  const value = source[name];
  return isRecord(value) ? ok(value) : fail(`campo "${name}": esperado objeto, veio ${typeOf(value)}`);
}

export function parseRiskCaseQueueItem(raw: unknown): Parsed<RiskCaseQueueItem> {
  const body = requireObject(raw, 'caso do antifraude');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`caso do antifraude: ${id.reason}`);
  const subjectAccountId = text(v, 'subjectAccountId');
  if (!subjectAccountId.ok) return fail(`caso do antifraude: ${subjectAccountId.reason}`);
  const subjectKind = oneOf(v, 'subjectKind', RISK_SUBJECT_KINDS);
  if (!subjectKind.ok) return fail(`caso do antifraude: ${subjectKind.reason}`);
  const status = oneOf(v, 'status', RISK_CASE_STATUSES);
  if (!status.ok) return fail(`caso do antifraude: ${status.reason}`);
  const priority = oneOf(v, 'priority', RISK_CASE_PRIORITIES);
  if (!priority.ok) return fail(`caso do antifraude: ${priority.reason}`);
  const openedAt = text(v, 'openedAt');
  if (!openedAt.ok) return fail(`caso do antifraude: ${openedAt.reason}`);
  const lastSignalAt = nullableText(v, 'lastSignalAt');
  if (!lastSignalAt.ok) return fail(`caso do antifraude: ${lastSignalAt.reason}`);
  const signalCount = nonNegativeInt(v, 'signalCount');
  if (!signalCount.ok) return fail(`caso do antifraude: ${signalCount.reason}`);
  const resolvedAt = nullableText(v, 'resolvedAt');
  if (!resolvedAt.ok) return fail(`caso do antifraude: ${resolvedAt.reason}`);
  const resolution = nullableOneOf(v, 'resolution', RISK_CASE_RESOLUTIONS);
  if (!resolution.ok) return fail(`caso do antifraude: ${resolution.reason}`);
  return ok({
    id: id.value,
    subjectAccountId: subjectAccountId.value,
    subjectKind: subjectKind.value,
    status: status.value,
    priority: priority.value,
    openedAt: openedAt.value,
    lastSignalAt: lastSignalAt.value,
    signalCount: signalCount.value,
    resolvedAt: resolvedAt.value,
    resolution: resolution.value,
  });
}

export function parseRiskCaseQueueResponse(raw: unknown): Parsed<RiskCaseQueueResult> {
  const body = requireObject(raw, 'fila de casos do antifraude');
  if (!body.ok) return body;
  const itemsRaw = body.value['items'];
  if (!Array.isArray(itemsRaw)) return fail(`fila de casos do antifraude: campo "items": esperado lista, veio ${typeOf(itemsRaw)}`);
  const items: RiskCaseQueueItem[] = [];
  for (const item of itemsRaw) {
    const parsed = parseRiskCaseQueueItem(item);
    if (!parsed.ok) return fail(`fila de casos do antifraude: ${parsed.reason}`);
    items.push(parsed.value);
  }
  const nextCursorRaw = body.value['nextCursor'];
  if (nextCursorRaw !== undefined && nextCursorRaw !== null && typeof nextCursorRaw !== 'string') return fail(`fila de casos do antifraude: campo "nextCursor": esperado texto ou null, veio ${typeOf(nextCursorRaw)}`);
  return ok({ items, nextCursor: nextCursorRaw ?? null });
}

function parseRiskCaseSubject(raw: unknown): Parsed<RiskCaseSubject> {
  const body = requireObject(raw, 'sujeito do caso');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`sujeito do caso: ${id.reason}`);
  const publicId = text(v, 'publicId');
  if (!publicId.ok) return fail(`sujeito do caso: ${publicId.reason}`);
  const accountType = oneOf(v, 'accountType', RISK_SUBJECT_KINDS);
  if (!accountType.ok) return fail(`sujeito do caso: ${accountType.reason}`);
  const status = text(v, 'status');
  if (!status.ok) return fail(`sujeito do caso: ${status.reason}`);
  const email = text(v, 'email');
  if (!email.ok) return fail(`sujeito do caso: ${email.reason}`);
  const fullName = text(v, 'fullName');
  if (!fullName.ok) return fail(`sujeito do caso: ${fullName.reason}`);
  const phone = nullableText(v, 'phone');
  if (!phone.ok) return fail(`sujeito do caso: ${phone.reason}`);
  const blockedAt = nullableText(v, 'blockedAt');
  if (!blockedAt.ok) return fail(`sujeito do caso: ${blockedAt.reason}`);
  const driverStatus = nullableText(v, 'driverStatus');
  if (!driverStatus.ok) return fail(`sujeito do caso: ${driverStatus.reason}`);
  const suspendedAt = nullableText(v, 'suspendedAt');
  if (!suspendedAt.ok) return fail(`sujeito do caso: ${suspendedAt.reason}`);
  return ok({
    id: id.value,
    publicId: publicId.value,
    accountType: accountType.value,
    status: status.value,
    email: email.value,
    fullName: fullName.value,
    phone: phone.value,
    blockedAt: blockedAt.value,
    driverStatus: driverStatus.value,
    suspendedAt: suspendedAt.value,
  });
}

function parseRiskCaseSignal(raw: unknown): Parsed<RiskCaseSignal> {
  const body = requireObject(raw, 'sinal do caso');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`sinal do caso: ${id.reason}`);
  const ruleCode = text(v, 'ruleCode');
  if (!ruleCode.ok) return fail(`sinal do caso: ${ruleCode.reason}`);
  const windowStart = text(v, 'windowStart');
  if (!windowStart.ok) return fail(`sinal do caso: ${windowStart.reason}`);
  const windowEnd = text(v, 'windowEnd');
  if (!windowEnd.ok) return fail(`sinal do caso: ${windowEnd.reason}`);
  const observedValue = finiteNumber(v, 'observedValue');
  if (!observedValue.ok) return fail(`sinal do caso: ${observedValue.reason}`);
  const thresholdApplied = finiteNumber(v, 'thresholdApplied');
  if (!thresholdApplied.ok) return fail(`sinal do caso: ${thresholdApplied.reason}`);
  const evidence = unknownRecord(v, 'evidence');
  if (!evidence.ok) return fail(`sinal do caso: ${evidence.reason}`);
  const createdAt = text(v, 'createdAt');
  if (!createdAt.ok) return fail(`sinal do caso: ${createdAt.reason}`);
  return ok({
    id: id.value,
    ruleCode: ruleCode.value,
    windowStart: windowStart.value,
    windowEnd: windowEnd.value,
    observedValue: observedValue.value,
    thresholdApplied: thresholdApplied.value,
    evidence: evidence.value,
    createdAt: createdAt.value,
  });
}

function parseRiskCaseHold(raw: unknown): Parsed<RiskCaseHold> {
  const body = requireObject(raw, 'contenção do caso');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`contenção do caso: ${id.reason}`);
  const kind = oneOf(v, 'kind', RISK_HOLD_KINDS);
  if (!kind.ok) return fail(`contenção do caso: ${kind.reason}`);
  const ruleCode = text(v, 'ruleCode');
  if (!ruleCode.ok) return fail(`contenção do caso: ${ruleCode.reason}`);
  const startsAt = text(v, 'startsAt');
  if (!startsAt.ok) return fail(`contenção do caso: ${startsAt.reason}`);
  const expiresAt = text(v, 'expiresAt');
  if (!expiresAt.ok) return fail(`contenção do caso: ${expiresAt.reason}`);
  const releasedAt = nullableText(v, 'releasedAt');
  if (!releasedAt.ok) return fail(`contenção do caso: ${releasedAt.reason}`);
  const releaseReason = nullableOneOf(v, 'releaseReason', RISK_HOLD_RELEASE_REASONS);
  if (!releaseReason.ok) return fail(`contenção do caso: ${releaseReason.reason}`);
  return ok({
    id: id.value,
    kind: kind.value,
    ruleCode: ruleCode.value,
    startsAt: startsAt.value,
    expiresAt: expiresAt.value,
    releasedAt: releasedAt.value,
    releaseReason: releaseReason.value,
  });
}

export function parseRiskCaseDetail(raw: unknown): Parsed<RiskCaseDetail> {
  const base = parseRiskCaseQueueItem(raw);
  if (!base.ok) return base;
  const body = requireObject(raw, 'detalhe do caso');
  if (!body.ok) return body;
  const v = body.value;
  const openedBy = nullableText(v, 'openedBy');
  if (!openedBy.ok) return fail(`detalhe do caso: ${openedBy.reason}`);
  const assignedTo = nullableText(v, 'assignedTo');
  if (!assignedTo.ok) return fail(`detalhe do caso: ${assignedTo.reason}`);
  const resolvedBy = nullableText(v, 'resolvedBy');
  if (!resolvedBy.ok) return fail(`detalhe do caso: ${resolvedBy.reason}`);
  const resolutionNote = nullableText(v, 'resolutionNote');
  if (!resolutionNote.ok) return fail(`detalhe do caso: ${resolutionNote.reason}`);
  const version = nonNegativeInt(v, 'version');
  if (!version.ok) return fail(`detalhe do caso: ${version.reason}`);
  const subjectRaw = v['subject'];
  let subject: RiskCaseSubject | null;
  if (subjectRaw === null) {
    subject = null;
  } else {
    const parsedSubject = parseRiskCaseSubject(subjectRaw);
    if (!parsedSubject.ok) return fail(`detalhe do caso: ${parsedSubject.reason}`);
    subject = parsedSubject.value;
  }
  const signalsRaw = v['signals'];
  if (!Array.isArray(signalsRaw)) return fail(`detalhe do caso: campo "signals": esperado lista, veio ${typeOf(signalsRaw)}`);
  const signals: RiskCaseSignal[] = [];
  for (const signal of signalsRaw) {
    const parsed = parseRiskCaseSignal(signal);
    if (!parsed.ok) return fail(`detalhe do caso: ${parsed.reason}`);
    signals.push(parsed.value);
  }
  const holdsRaw = v['holds'];
  if (!Array.isArray(holdsRaw)) return fail(`detalhe do caso: campo "holds": esperado lista, veio ${typeOf(holdsRaw)}`);
  const holds: RiskCaseHold[] = [];
  for (const hold of holdsRaw) {
    const parsed = parseRiskCaseHold(hold);
    if (!parsed.ok) return fail(`detalhe do caso: ${parsed.reason}`);
    holds.push(parsed.value);
  }
  return ok({ ...base.value, openedBy: openedBy.value, assignedTo: assignedTo.value, resolvedBy: resolvedBy.value, resolutionNote: resolutionNote.value, version: version.value, subject, signals, holds });
}

export function parseRiskRule(raw: unknown): Parsed<RiskRule> {
  const body = requireObject(raw, 'regra do antifraude');
  if (!body.ok) return body;
  const v = body.value;
  const code = oneOf(v, 'code', RISK_RULE_CODES);
  if (!code.ok) return fail(`regra do antifraude: ${code.reason}`);
  const action = oneOf(v, 'action', RISK_RULE_ACTIONS);
  if (!action.ok) return fail(`regra do antifraude: ${action.reason}`);
  const enabled = boolField(v, 'enabled');
  if (!enabled.ok) return fail(`regra do antifraude: ${enabled.reason}`);
  const threshold = nullablePositiveInt(v, 'threshold');
  if (!threshold.ok) return fail(`regra do antifraude: ${threshold.reason}`);
  const windowHours = nullablePositiveInt(v, 'windowHours');
  if (!windowHours.ok) return fail(`regra do antifraude: ${windowHours.reason}`);
  const holdHours = nullablePositiveInt(v, 'holdHours');
  if (!holdHours.ok) return fail(`regra do antifraude: ${holdHours.reason}`);
  const configVersion = text(v, 'configVersion');
  if (!configVersion.ok) return fail(`regra do antifraude: ${configVersion.reason}`);
  const updatedBy = nullableText(v, 'updatedBy');
  if (!updatedBy.ok) return fail(`regra do antifraude: ${updatedBy.reason}`);
  const updatedAt = text(v, 'updatedAt');
  if (!updatedAt.ok) return fail(`regra do antifraude: ${updatedAt.reason}`);
  return ok({
    code: code.value,
    action: action.value,
    enabled: enabled.value,
    threshold: threshold.value,
    windowHours: windowHours.value,
    holdHours: holdHours.value,
    configVersion: configVersion.value,
    updatedBy: updatedBy.value,
    updatedAt: updatedAt.value,
  });
}

export function parseRiskRuleList(raw: unknown): Parsed<readonly RiskRule[]> {
  if (!Array.isArray(raw)) return fail(`catálogo de regras do antifraude: esperado lista, veio ${typeOf(raw)}`);
  const rules: RiskRule[] = [];
  for (const item of raw) {
    const parsed = parseRiskRule(item);
    if (!parsed.ok) return fail(`catálogo de regras do antifraude: ${parsed.reason}`);
    rules.push(parsed.value);
  }
  return ok(rules);
}

/** `POST /v1/admin/risk/cases` — forma reduzida do caso recém-aberto. */
export function parseOpenRiskCaseResult(raw: unknown): Parsed<OpenRiskCaseResult> {
  const body = requireObject(raw, 'caso aberto');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`caso aberto: ${id.reason}`);
  const subjectAccountId = text(v, 'subjectAccountId');
  if (!subjectAccountId.ok) return fail(`caso aberto: ${subjectAccountId.reason}`);
  const subjectKind = oneOf(v, 'subjectKind', RISK_SUBJECT_KINDS);
  if (!subjectKind.ok) return fail(`caso aberto: ${subjectKind.reason}`);
  const status = oneOf(v, 'status', RISK_CASE_STATUSES);
  if (!status.ok) return fail(`caso aberto: ${status.reason}`);
  const priority = oneOf(v, 'priority', RISK_CASE_PRIORITIES);
  if (!priority.ok) return fail(`caso aberto: ${priority.reason}`);
  const openedAt = text(v, 'openedAt');
  if (!openedAt.ok) return fail(`caso aberto: ${openedAt.reason}`);
  const openedBy = nullableText(v, 'openedBy');
  if (!openedBy.ok) return fail(`caso aberto: ${openedBy.reason}`);
  const version = nonNegativeInt(v, 'version');
  if (!version.ok) return fail(`caso aberto: ${version.reason}`);
  return ok({
    id: id.value,
    subjectAccountId: subjectAccountId.value,
    subjectKind: subjectKind.value,
    status: status.value,
    priority: priority.value,
    openedAt: openedAt.value,
    openedBy: openedBy.value,
    version: version.value,
  });
}

/** `POST /v1/admin/risk/cases/:id/assign`. */
export function parseAssignRiskCaseResult(raw: unknown): Parsed<AssignRiskCaseResult> {
  const body = requireObject(raw, 'caso assumido');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`caso assumido: ${id.reason}`);
  const assignedTo = text(v, 'assignedTo');
  if (!assignedTo.ok) return fail(`caso assumido: ${assignedTo.reason}`);
  const version = nonNegativeInt(v, 'version');
  if (!version.ok) return fail(`caso assumido: ${version.reason}`);
  return ok({ id: id.value, assignedTo: assignedTo.value, version: version.value });
}

/** `POST /v1/admin/risk/holds/:id/release`. */
export function parseReleaseRiskHoldResult(raw: unknown): Parsed<ReleaseRiskHoldResult> {
  const body = requireObject(raw, 'contenção liberada');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`contenção liberada: ${id.reason}`);
  const caseId = text(v, 'caseId');
  if (!caseId.ok) return fail(`contenção liberada: ${caseId.reason}`);
  const releasedAt = text(v, 'releasedAt');
  if (!releasedAt.ok) return fail(`contenção liberada: ${releasedAt.reason}`);
  const releasedBy = text(v, 'releasedBy');
  if (!releasedBy.ok) return fail(`contenção liberada: ${releasedBy.reason}`);
  const releaseReason = v['releaseReason'];
  if (releaseReason !== 'cleared') return fail(`contenção liberada: campo "releaseReason": esperado "cleared", veio ${typeOf(releaseReason)}`);
  return ok({ id: id.value, caseId: caseId.value, releasedAt: releasedAt.value, releasedBy: releasedBy.value, releaseReason: 'cleared' });
}

export function parseResolveRiskCaseResult(raw: unknown): Parsed<ResolveRiskCaseResult> {
  const body = requireObject(raw, 'resolução do caso');
  if (!body.ok) return body;
  const v = body.value;
  const id = text(v, 'id');
  if (!id.ok) return fail(`resolução do caso: ${id.reason}`);
  const status = v['status'];
  if (status !== 'resolved') return fail(`resolução do caso: campo "status": esperado "resolved", veio ${typeOf(status)}`);
  const resolution = oneOf(v, 'resolution', RISK_CASE_RESOLUTIONS);
  if (!resolution.ok) return fail(`resolução do caso: ${resolution.reason}`);
  const resolvedAt = text(v, 'resolvedAt');
  if (!resolvedAt.ok) return fail(`resolução do caso: ${resolvedAt.reason}`);
  const version = nonNegativeInt(v, 'version');
  if (!version.ok) return fail(`resolução do caso: ${version.reason}`);
  return ok({ id: id.value, status: 'resolved', resolution: resolution.value, resolvedAt: resolvedAt.value, version: version.value });
}
