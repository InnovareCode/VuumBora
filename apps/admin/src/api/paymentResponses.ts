import type { PaymentConnectionTestResult, GatewayCredentialsView, PaymentEnvironment, PaymentSettingsView, ProviderAdminView } from './paymentTypes';
import type { SecretState } from './integrationsTypes';

/** Validação das respostas do gateway de pagamento — mesmo padrão autocontido e FALHA FECHADA de `integrationsResponses.ts`. */

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

type Obj = Readonly<Record<string, unknown>>;

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });

const SECRET_STATES: readonly SecretState[] = ['set', 'missing', 'unreadable'];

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

function bool(source: Obj, name: string): Parsed<boolean> {
  const value = source[name];
  return typeof value === 'boolean' ? ok(value) : fail(`campo "${name}": esperado booleano, veio ${typeOf(value)}`);
}

function stringArray(source: Obj, name: string): Parsed<readonly string[]> {
  const value = source[name];
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? ok(value as readonly string[]) : fail(`campo "${name}": esperado lista de texto, veio ${typeOf(value)}`);
}

function secretState(source: Obj, name: string): Parsed<SecretState> {
  const value = source[name];
  return typeof value === 'string' && (SECRET_STATES as readonly string[]).includes(value)
    ? ok(value as SecretState)
    : fail(`campo "${name}": estado de segredo desconhecido (${typeOf(value)})`);
}

function environment(source: Obj, name: string): Parsed<PaymentEnvironment> {
  const value = source[name];
  return value === 'SANDBOX' || value === 'PRODUCTION' ? ok(value) : fail(`campo "${name}": ambiente desconhecido (${typeOf(value)})`);
}

function credentialsView(raw: unknown, what: string): Parsed<GatewayCredentialsView> {
  const body = requireObject(raw, what);
  if (!body.ok) return body;
  const accessToken = secretState(body.value, 'accessToken');
  if (!accessToken.ok) return fail(`${what}: ${accessToken.reason}`);
  const webhookSecret = secretState(body.value, 'webhookSecret');
  if (!webhookSecret.ok) return fail(`${what}: ${webhookSecret.reason}`);
  const publicKey = nullableText(body.value, 'publicKey');
  if (!publicKey.ok) return fail(`${what}: ${publicKey.reason}`);
  return ok({ accessToken: accessToken.value, webhookSecret: webhookSecret.value, publicKey: publicKey.value });
}

export function parseProviderAdminView(raw: unknown): Parsed<ProviderAdminView> {
  const body = requireObject(raw, 'provedor de pagamento');
  if (!body.ok) return body;

  const provider = text(body.value, 'provider');
  if (!provider.ok) return fail(`provedor de pagamento: ${provider.reason}`);
  const displayName = text(body.value, 'displayName');
  if (!displayName.ok) return fail(`provedor de pagamento: ${displayName.reason}`);
  const registered = bool(body.value, 'registered');
  if (!registered.ok) return fail(`provedor de pagamento: ${registered.reason}`);

  const servesObj = requireObject(body.value['serves'], 'provedor de pagamento: campo "serves"');
  if (!servesObj.ok) return servesObj;
  const servesPix = bool(servesObj.value, 'pix');
  if (!servesPix.ok) return fail(`provedor de pagamento: serves.${servesPix.reason}`);
  const servesCard = bool(servesObj.value, 'card');
  if (!servesCard.ok) return fail(`provedor de pagamento: serves.${servesCard.reason}`);

  const env = environment(body.value, 'environment');
  if (!env.ok) return fail(`provedor de pagamento: ${env.reason}`);

  const credentialsObj = requireObject(body.value['credentials'], 'provedor de pagamento: campo "credentials"');
  if (!credentialsObj.ok) return credentialsObj;
  const production = credentialsView(credentialsObj.value['production'], 'provedor de pagamento: credentials.production');
  if (!production.ok) return production;
  const sandbox = credentialsView(credentialsObj.value['sandbox'], 'provedor de pagamento: credentials.sandbox');
  if (!sandbox.ok) return sandbox;

  const statementDescriptor = nullableText(body.value, 'statementDescriptor');
  if (!statementDescriptor.ok) return fail(`provedor de pagamento: ${statementDescriptor.reason}`);
  const effectiveStatementDescriptor = text(body.value, 'effectiveStatementDescriptor');
  if (!effectiveStatementDescriptor.ok) return fail(`provedor de pagamento: ${effectiveStatementDescriptor.reason}`);
  const webhookUrl = text(body.value, 'webhookUrl');
  if (!webhookUrl.ok) return fail(`provedor de pagamento: ${webhookUrl.reason}`);
  const updatedAt = nullableText(body.value, 'updatedAt');
  if (!updatedAt.ok) return fail(`provedor de pagamento: ${updatedAt.reason}`);
  const updatedBy = nullableText(body.value, 'updatedBy');
  if (!updatedBy.ok) return fail(`provedor de pagamento: ${updatedBy.reason}`);
  const configVersion = nullableText(body.value, 'configVersion');
  if (!configVersion.ok) return fail(`provedor de pagamento: ${configVersion.reason}`);

  return ok({
    provider: provider.value,
    displayName: displayName.value,
    registered: registered.value,
    serves: { pix: servesPix.value, card: servesCard.value },
    environment: env.value,
    credentials: { production: production.value, sandbox: sandbox.value },
    statementDescriptor: statementDescriptor.value,
    effectiveStatementDescriptor: effectiveStatementDescriptor.value,
    webhookUrl: webhookUrl.value,
    updatedAt: updatedAt.value,
    updatedBy: updatedBy.value,
    configVersion: configVersion.value,
  });
}

export function parsePaymentSettingsResponse(raw: unknown): Parsed<PaymentSettingsView> {
  const body = requireObject(raw, 'configuração de pagamento');
  if (!body.ok) return body;

  const routingObj = requireObject(body.value['routing'], 'configuração de pagamento: campo "routing"');
  if (!routingObj.ok) return routingObj;
  const pix = text(routingObj.value, 'pix');
  if (!pix.ok) return fail(`configuração de pagamento: routing.${pix.reason}`);
  const card = text(routingObj.value, 'card');
  if (!card.ok) return fail(`configuração de pagamento: routing.${card.reason}`);
  const routingVersion = text(routingObj.value, 'configVersion');
  if (!routingVersion.ok) return fail(`configuração de pagamento: routing.${routingVersion.reason}`);

  const runtimeObj = requireObject(body.value['runtime'], 'configuração de pagamento: campo "runtime"');
  if (!runtimeObj.ok) return runtimeObj;
  const productionInstance = bool(runtimeObj.value, 'productionInstance');
  if (!productionInstance.ok) return fail(`configuração de pagamento: runtime.${productionInstance.reason}`);
  const billingAvailable = bool(runtimeObj.value, 'billingAvailable');
  if (!billingAvailable.ok) return fail(`configuração de pagamento: runtime.${billingAvailable.reason}`);
  const reasons = stringArray(runtimeObj.value, 'reasons');
  if (!reasons.ok) return fail(`configuração de pagamento: runtime.${reasons.reason}`);

  const providersRaw = body.value['providers'];
  if (!Array.isArray(providersRaw)) return fail(`configuração de pagamento: campo "providers": esperado lista, veio ${typeOf(providersRaw)}`);
  const providers: ProviderAdminView[] = [];
  for (const item of providersRaw) {
    const parsed = parseProviderAdminView(item);
    if (!parsed.ok) return fail(`configuração de pagamento: ${parsed.reason}`);
    providers.push(parsed.value);
  }

  return ok({
    routing: { pix: pix.value, card: card.value, configVersion: routingVersion.value },
    runtime: { productionInstance: productionInstance.value, billingAvailable: billingAvailable.value, reasons: reasons.value },
    providers,
  });
}

export function parseRoutingResponse(raw: unknown): Parsed<{ readonly pix: string; readonly card: string; readonly configVersion: string }> {
  const body = requireObject(raw, 'roteamento de pagamento');
  if (!body.ok) return body;
  const pix = text(body.value, 'pix');
  if (!pix.ok) return fail(`roteamento de pagamento: ${pix.reason}`);
  const card = text(body.value, 'card');
  if (!card.ok) return fail(`roteamento de pagamento: ${card.reason}`);
  const configVersion = text(body.value, 'configVersion');
  if (!configVersion.ok) return fail(`roteamento de pagamento: ${configVersion.reason}`);
  return ok({ pix: pix.value, card: card.value, configVersion: configVersion.value });
}

export function parseConnectionTestResponse(raw: unknown): Parsed<PaymentConnectionTestResult> {
  const body = requireObject(raw, 'resultado do teste de conexão');
  if (!body.ok) return body;
  const env = environment(body.value, 'environment');
  if (!env.ok) return fail(`resultado do teste de conexão: ${env.reason}`);
  const accountLabel = nullableText(body.value, 'accountLabel');
  if (!accountLabel.ok) return fail(`resultado do teste de conexão: ${accountLabel.reason}`);
  return ok({ environment: env.value, accountLabel: accountLabel.value });
}
