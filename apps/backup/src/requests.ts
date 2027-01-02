/**
 * Processa a fila `backup_requests` (docs/contrato-admin-backup.md §Rotas): um pedido por vez,
 * reivindicado atomicamente (`claimNextRequest`, `FOR UPDATE SKIP LOCKED`) — dois processos nunca
 * pegam o mesmo, e um reinício no meio nunca deixa `running` preso (`recovery.ts` cuida disso no boot).
 *
 * Formato esperado de `payload_sealed` por `kind` (documentado aqui para quem implementar as rotas
 * admin — nenhuma rota HTTP faz parte deste workspace):
 *   - `run`, `verify`, `test_connection`, `disconnect`, `refresh_files`: sem payload (`null`).
 *     `verify` pode vir com `file_id` preenchido (não lacrado — não é segredo) para conferir um
 *     arquivo específico; vazio = o mais recente da pasta.
 *   - `connect`: `payload_sealed = seal('google_code', JSON.stringify({ code, redirectUri }), publicKey)`.
 */
import { loadSettings, loadGoogleConnection, openGoogleClientSecret, openServerMasterKeyRaw, settingsMacFieldsOf, tokenGetterFrom } from './context.js';
import { openText, seal, type ServiceKeyPair } from './sealed-box.js';
import { computeConnectMac } from './backup-signature.js';
import { ensureTrustedSettings, SettingsUntrustedError, type TrustStore } from './trust-store.js';
import { exchangeCodeForTokens, fetchAccountEmail, revokeGoogleToken, OAUTH_FOLDER_NAME } from './drive-oauth.js';
import { findFolderByName, createFolder, checkDriveFolder, listDriveDumps, DriveFailure, type DriveEndpoints } from './drive.js';
import type { OAuthEndpoints } from './drive-oauth.js';
import { backupErrorCodeOf } from './drive-error-mapping.js';
import { performCopy } from './copy-pipeline.js';
import { performVerify } from './verify-pipeline.js';
import { openBackupKey, openServerMasterKey } from './context.js';
import * as repo from './repo.js';
import { env } from './env.js';
import { logger } from './logger.js';

export class RequestHandlingError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'RequestHandlingError';
  }
}

/** Só para teste: aponta Drive/OAuth a um servidor local em vez do Google de verdade. */
export type RequestEndpoints = { drive?: DriveEndpoints; oauth?: OAuthEndpoints };

/** Processa UM pedido da fila. `true` se havia um (processado, com sucesso ou falha); `false` se a fila estava vazia. */
export async function processNextRequest(identity: ServiceKeyPair, trust: TrustStore, backupsDir: string, endpoints?: RequestEndpoints): Promise<boolean> {
  const request = await repo.claimNextRequest();
  if (!request) return false;

  logger.info('requests.claimed', { id: request.id, kind: request.kind });
  try {
    const result = await handle(request, identity, trust, backupsDir, endpoints);
    await repo.finishRequestDone(request.id, result);
    logger.info('requests.done', { id: request.id, kind: request.kind });
  } catch (error) {
    const code = error instanceof SettingsUntrustedError ? 'settings_untrusted' : error instanceof RequestHandlingError ? error.code : error instanceof DriveFailure ? backupErrorCodeOf(error) : 'unknown';
    const message = error instanceof Error ? error.message : String(error);
    await repo.finishRequestFailed(request.id, code, { message: message.slice(0, 500) });
    logger.error('requests.failed', { id: request.id, kind: request.kind, code });
  }
  return true;
}

async function handle(request: repo.RequestRow, identity: ServiceKeyPair, trust: TrustStore, backupsDir: string, endpoints?: RequestEndpoints): Promise<Record<string, unknown>> {
  const settingsRow = await loadSettings();
  const connectionRow = await loadGoogleConnection();
  // Nenhum ramo abaixo abre chave/credencial sem isto primeiro (§"Assinatura") — inclusive `disconnect`,
  // que embora não precise de segredo nenhum daqui, não deve seguir um pedido válido numa linha já
  // adulterada (se a assinatura não bate, algo mexeu em `backup_settings` fora do painel).
  const trustedSigningKey = await ensureTrustedSettings(trust, backupsDir, settingsRow.settings_mac, settingsMacFieldsOf(settingsRow), () => openServerMasterKeyRaw(settingsRow, identity));

  switch (request.kind) {
    case 'run': {
      const backupKey = openBackupKey(settingsRow, identity, trustedSigningKey);
      if (!backupKey) throw new RequestHandlingError('Ainda não existe uma chave de backup.', 'key_missing');
      const getToken = tokenGetterFrom(settingsRow, connectionRow, identity, trustedSigningKey, endpoints?.oauth);
      if (!getToken || !connectionRow.folder_id) throw new RequestHandlingError('O Google Drive ainda não está conectado.', 'google_no_refresh_token');
      const run = await performCopy({
        trigger: 'manual',
        databaseUrl: env.DATABASE_URL,
        backupKey,
        documentsDir: env.DOCUMENTS_DIR,
        includeDocuments: settingsRow.include_documents,
        serverMasterKey: openServerMasterKey(settingsRow, identity, trustedSigningKey),
        retentionDays: settingsRow.retention_days,
        folderId: connectionRow.folder_id,
        getToken,
        ...(endpoints?.drive ? { driveEndpoints: endpoints.drive } : {}),
      });
      if (run.status === 'failed') throw new RequestHandlingError(run.error_detail ?? 'A cópia falhou.', run.error_code ?? 'unknown');
      return { runId: run.id, fileName: run.file_name, sizeBytes: run.size_bytes };
    }

    case 'verify': {
      const backupKey = openBackupKey(settingsRow, identity, trustedSigningKey);
      if (!backupKey) throw new RequestHandlingError('Ainda não existe uma chave de backup.', 'key_missing');
      const getToken = tokenGetterFrom(settingsRow, connectionRow, identity, trustedSigningKey, endpoints?.oauth);
      if (!getToken || !connectionRow.folder_id) throw new RequestHandlingError('O Google Drive ainda não está conectado.', 'google_no_refresh_token');
      const run = await performVerify({ trigger: 'manual', backupKey, folderId: connectionRow.folder_id, getToken, fileId: request.file_id, ...(endpoints?.drive ? { driveEndpoints: endpoints.drive } : {}) });
      if (run.status === 'failed') throw new RequestHandlingError(run.error_detail ?? 'A conferência falhou.', run.error_code ?? 'unknown');
      return { runId: run.id, tablesCount: run.tables_count, documentsCount: run.documents_count };
    }

    case 'test_connection': {
      const getToken = tokenGetterFrom(settingsRow, connectionRow, identity, trustedSigningKey, endpoints?.oauth);
      if (!getToken || !connectionRow.folder_id) throw new RequestHandlingError('O Google Drive ainda não está conectado.', 'google_no_refresh_token');
      await checkDriveFolder(getToken, connectionRow.folder_id, endpoints?.drive);
      return { ok: true };
    }

    case 'connect': {
      if (!request.payload_sealed) throw new RequestHandlingError('Pedido de conexão sem o código do Google.', 'unknown');
      const clientSecret = openGoogleClientSecret(settingsRow, identity, trustedSigningKey);
      if (!settingsRow.google_client_id || !clientSecret) throw new RequestHandlingError('Faltam as credenciais do Google (client id/secret).', 'google_client_invalid');
      const payloadText = openText('google_code', request.payload_sealed, identity.privateKey, identity.publicKey);
      const payload = JSON.parse(payloadText) as { code: string; redirectUri: string; mac?: string };
      // O `mac` amarra este `code`/`redirectUri` ao admin que pediu (§"Assinatura", `connect`) — sem
      // isto, um `backup_requests` de kind `connect` inserido direto no banco (papel `vuumbora_api`, que
      // lacra à vontade com a chave pública legível) trocaria um código por um token de conta que o dono
      // nunca autorizou. `requestedBy` vem do PRÓPRIO pedido (não do payload, que o atacante controla).
      if (!payload.mac || computeConnectMac(trustedSigningKey, { code: payload.code, redirectUri: payload.redirectUri, requestedBy: request.requested_by }) !== payload.mac) {
        throw new SettingsUntrustedError('O pedido de conexão não tem uma assinatura válida.');
      }

      const tokens = await exchangeCodeForTokens({ clientId: settingsRow.google_client_id, clientSecret, code: payload.code, redirectUri: payload.redirectUri, ...(endpoints?.oauth ? { endpoints: endpoints.oauth } : {}) });
      if (!tokens.refreshToken) throw new RequestHandlingError('O Google não devolveu um refresh token (conecte de novo; o app precisa estar fora do modo de teste no Google Cloud).', 'google_no_refresh_token');
      const email = await fetchAccountEmail(tokens.accessToken, endpoints?.oauth);

      const getToken = async () => tokens.accessToken;
      let folderId = await findFolderByName(getToken, OAUTH_FOLDER_NAME, endpoints?.drive);
      if (!folderId) folderId = await createFolder(getToken, OAUTH_FOLDER_NAME, endpoints?.drive);

      // O refresh token vai lacrado com a PRÓPRIA chave pública deste serviço — só ele abre de volta.
      const refreshTokenSealed = seal('google_refresh_token', tokens.refreshToken, identity.publicKey);
      await repo.setGoogleConnection({ email, refreshTokenSealed, folderId, status: 'connected' });
      // `activated_at` é SÓ da API (§"Tabelas") — marca a primeira vez que o DONO ligou o automático no
      // painel, não o momento em que o serviço terminou de conectar o Google. Conectar a conta é uma
      // etapa da configuração; ligar é uma decisão explícita à parte (pode nunca ligar, ou ligar dias
      // depois). Gravar aqui também faria o legado parar cedo demais, sem o dono ter escolhido isso.
      // E-mail é dado pessoal: no log só o domínio (o suficiente para depurar "conectou a conta certa?").
      logger.info('requests.google_connected', { emailDomain: email.split('@')[1] ?? null });
      return { email, folderId };
    }

    case 'disconnect': {
      if (connectionRow.refresh_token_sealed) {
        try {
          const token = openText('google_refresh_token', connectionRow.refresh_token_sealed, identity.privateKey, identity.publicKey);
          await revokeGoogleToken(token, endpoints?.oauth);
        } catch (error) {
          logger.warn('requests.disconnect_revoke_failed', { message: error instanceof Error ? error.message : String(error) });
        }
      }
      await repo.clearGoogleConnection('disconnected');
      return { ok: true };
    }

    case 'refresh_files': {
      const getToken = tokenGetterFrom(settingsRow, connectionRow, identity, trustedSigningKey, endpoints?.oauth);
      if (!getToken || !connectionRow.folder_id) throw new RequestHandlingError('O Google Drive ainda não está conectado.', 'google_no_refresh_token');
      const files = await listDriveDumps(getToken, connectionRow.folder_id, endpoints?.drive);
      for (const f of files) await repo.upsertBackupFile({ driveId: f.id, name: f.name, createdAt: f.createdAt, sizeBytes: f.size, keyFingerprint: null });
      await repo.pruneBackupFilesExcept(files.map((f) => f.id));
      return { count: files.length };
    }

    default:
      throw new RequestHandlingError(`Tipo de pedido desconhecido: "${request.kind}".`, 'unknown');
  }
}
