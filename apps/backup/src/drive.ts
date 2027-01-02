/**
 * Google Drive como destino do backup, via OAuth em nome do DONO ("Conectar com Google" — conta de
 * serviço não tem espaço próprio no Drive). Portado de `InnoChat-nucleo/src/modules/backup/drive.ts`,
 * sem `googleapis`: a superfície usada é pequena (token, subir, listar, apagar, baixar) e cabe em
 * `node:https`.
 *
 * Toda falha sai CLASSIFICADA (`FailureCategory`) numa causa que pede uma ação diferente — a
 * tradução para `BackupErrorCode` (docs/contrato-admin-backup.md) é de quem chama (`policy-errors.ts`).
 *
 * `endpoints` é injetável (default = Google de verdade) só para os testes apontarem a um servidor
 * HTTP local, sem precisar mockar DNS nem módulo nenhum.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';

export type FailureCategory = 'oauth_client_invalid' | 'oauth_disconnected' | 'folder' | 'quota' | 'network' | 'unknown';

export class DriveFailure extends Error {
  constructor(
    message: string,
    readonly category: FailureCategory,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'DriveFailure';
  }
}

export type DriveEndpoints = { api: string; apiUpload: string };
export const GOOGLE_ENDPOINTS: DriveEndpoints = { api: 'https://www.googleapis.com/drive/v3', apiUpload: 'https://www.googleapis.com/upload/drive/v3' };

const JSON_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
const MAX_BODY_CHARS = 64 * 1024;

function errorDetail(body: string): { reason: string; message: string } {
  try {
    const obj = JSON.parse(body) as { error?: { message?: string; errors?: Array<{ reason?: string; message?: string }> } | string };
    if (typeof obj.error === 'string') return { reason: obj.error, message: '' };
    const first = obj.error?.errors?.[0];
    return { reason: first?.reason ?? '', message: obj.error?.message ?? first?.message ?? '' };
  } catch {
    return { reason: '', message: body.slice(0, 300) };
  }
}

export function classifyDriveFailure(status: number, body: string): FailureCategory {
  const { reason, message } = errorDetail(body);
  const text = `${reason} ${message}`.toLowerCase();
  if (text.includes('storagequotaexceeded') || text.includes('quotaexceeded') || text.includes('storage quota')) return 'quota';
  if (status === 401 || text.includes('invalid_grant') || text.includes('invalid_client') || text.includes('unauthorized_client') || text.includes('invalid credentials')) {
    return 'oauth_disconnected';
  }
  if (status === 404 || text.includes('notfound') || text.includes('file not found') || text.includes('insufficientfilepermissions') || (status === 403 && (text.includes('permission') || text.includes('forbidden')))) {
    return 'folder';
  }
  if (status === 429 || status >= 500 || text.includes('ratelimit') || text.includes('backenderror')) return 'network';
  return 'unknown';
}

function httpFailure(status: number, body: string, doing: string): DriveFailure {
  const category = classifyDriveFailure(status, body);
  const { reason, message } = errorDetail(body);
  const raw = [reason, message].filter(Boolean).join(': ').slice(0, 400) || `HTTP ${status}`;
  return new DriveFailure(`${doing}: o Google respondeu ${status} (${raw}).`, category, status);
}

type HttpResponse = { status: number; text: string; headers: IncomingMessage['headers'] };

function client(url: string): typeof http | typeof https {
  return url.startsWith('https:') ? https : http;
}

function request(url: string, opts: { method: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const req = client(url).request(url, { method: opts.method, headers: opts.headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        if (text.length < MAX_BODY_CHARS) text += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text, headers: res.headers }));
    });
    req.setTimeout(opts.timeoutMs ?? JSON_TIMEOUT_MS, () => req.destroy(new Error('tempo esgotado esperando o Google responder')));
    req.on('error', (err) => reject(new DriveFailure(`Não foi possível falar com o Google Drive: ${err.message}.`, 'network')));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

export type TokenGetter = () => Promise<string>;

/** Aceita id da pasta OU URL colada. `null` se não reconhecer. */
export function normalizeFolderId(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;
  const fromUrl = raw.match(/\/folders\/([A-Za-z0-9_-]+)/);
  if (fromUrl) return fromUrl[1]!;
  if (/^[A-Za-z0-9_-]{10,}$/.test(raw)) return raw;
  return null;
}

export type DriveFile = { id: string; name: string; createdAt: Date; size: number | null };

function dumpsQuery(folderId: string): string {
  return `'${folderId}' in parents and trashed = false and name contains 'vuumbora-'`;
}

export async function listDriveDumps(getToken: TokenGetter, folderId: string, endpoints: DriveEndpoints = GOOGLE_ENDPOINTS): Promise<DriveFile[]> {
  const token = await getToken();
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const url =
      `${endpoints.api}/files?q=${encodeURIComponent(dumpsQuery(folderId))}&pageSize=200&orderBy=createdTime` +
      `&fields=${encodeURIComponent('nextPageToken,files(id,name,createdTime,size)')}&supportsAllDrives=true&includeItemsFromAllDrives=true` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const res = await request(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
    if (res.status !== 200) throw httpFailure(res.status, res.text, 'Ao listar os backups na pasta do Drive');
    const data = JSON.parse(res.text) as { nextPageToken?: string; files?: Array<{ id: string; name: string; createdTime: string; size?: string }> };
    for (const f of data.files ?? []) files.push({ id: f.id, name: f.name, createdAt: new Date(f.createdTime), size: f.size ? Number(f.size) : null });
    pageToken = data.nextPageToken;
  } while (pageToken);
  return files;
}

/** Busca uma pasta de nome `name` que o app já enxergue (escopo `drive.file`: só o que ele mesmo criou). `null` se não achar. */
export async function findFolderByName(getToken: TokenGetter, name: string, endpoints: DriveEndpoints = GOOGLE_ENDPOINTS): Promise<string | null> {
  const token = await getToken();
  const q = `name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const res = await request(`${endpoints.api}/files?q=${encodeURIComponent(q)}&pageSize=1&fields=${encodeURIComponent('files(id)')}&supportsAllDrives=true&includeItemsFromAllDrives=true`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status !== 200) throw httpFailure(res.status, res.text, 'Ao procurar a pasta de backups no Drive');
  const data = JSON.parse(res.text) as { files?: Array<{ id: string }> };
  return data.files?.[0]?.id ?? null;
}

export async function createFolder(getToken: TokenGetter, name: string, endpoints: DriveEndpoints = GOOGLE_ENDPOINTS): Promise<string> {
  const token = await getToken();
  const res = await request(`${endpoints.api}/files`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }),
  });
  if (res.status !== 200) throw httpFailure(res.status, res.text, 'Ao criar a pasta de backups no Drive');
  const data = JSON.parse(res.text) as { id?: string };
  if (!data.id) throw new DriveFailure('O Google criou a pasta mas não devolveu o id dela.', 'unknown');
  return data.id;
}

export async function checkDriveFolder(getToken: TokenGetter, folderId: string, endpoints: DriveEndpoints = GOOGLE_ENDPOINTS): Promise<void> {
  const token = await getToken();
  const res = await request(`${endpoints.api}/files/${encodeURIComponent(folderId)}?fields=${encodeURIComponent('id,mimeType,trashed,capabilities(canAddChildren)')}&supportsAllDrives=true`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status !== 200) throw httpFailure(res.status, res.text, 'Ao abrir a pasta do Drive');
  const folder = JSON.parse(res.text) as { mimeType?: string; trashed?: boolean; capabilities?: { canAddChildren?: boolean } };
  if (folder.trashed || folder.mimeType !== 'application/vnd.google-apps.folder') throw new DriveFailure('O id informado não é uma pasta, ou ela está na lixeira.', 'folder');
  if (folder.capabilities?.canAddChildren === false) throw new DriveFailure('A pasta existe, mas esta conta não pode colocar arquivos nela.', 'folder');
}

function streamUpload(url: string, file: string, size: number): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const req = client(url).request(url, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        if (text.length < MAX_BODY_CHARS) text += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text, headers: res.headers }));
    });
    req.setTimeout(UPLOAD_TIMEOUT_MS, () => req.destroy(new Error('o envio ficou parado por tempo demais')));
    req.on('error', (err) => reject(new DriveFailure(`O envio do backup para o Drive foi interrompido: ${err.message}.`, 'network')));
    const reader = createReadStream(file);
    reader.on('error', (err) => {
      req.destroy();
      reject(new DriveFailure(`Não foi possível ler o arquivo para enviar: ${err.message}.`, 'network'));
    });
    reader.pipe(req);
  });
}

async function confirmUploaded(getToken: TokenGetter, fileId: string, expectedSize: number, endpoints: DriveEndpoints): Promise<void> {
  const token = await getToken();
  const res = await request(`${endpoints.api}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent('id,name,size,trashed')}&supportsAllDrives=true`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status !== 200) throw httpFailure(res.status, res.text, 'Ao conferir o backup recém-enviado');
  const file = JSON.parse(res.text) as { size?: string; trashed?: boolean };
  if (file.trashed) throw new DriveFailure('O backup foi enviado e já está na lixeira do Drive.', 'folder');
  const size = file.size ? Number(file.size) : null;
  if (size !== null && size !== expectedSize) throw new DriveFailure(`O backup chegou ao Drive com ${size} bytes, mas tem ${expectedSize}. O envio ficou pela metade.`, 'network');
}

/** Sobe o `.vbk` e CONFIRMA que chegou (tamanho, não está na lixeira). A confirmação autoriza a retenção a apagar qualquer coisa depois. */
export async function uploadBackupToDrive(opts: { getToken: TokenGetter; folderId: string; file: string; name: string; size: number; endpoints?: DriveEndpoints }): Promise<{ fileId: string }> {
  const endpoints = opts.endpoints ?? GOOGLE_ENDPOINTS;
  const token = await opts.getToken();
  const metadata = JSON.stringify({ name: opts.name, parents: [opts.folderId] });
  const start = await request(`${endpoints.apiUpload}/files?uploadType=resumable&supportsAllDrives=true`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'Content-Length': String(Buffer.byteLength(metadata)),
      'X-Upload-Content-Type': 'application/octet-stream',
      'X-Upload-Content-Length': String(opts.size),
    },
    body: metadata,
  });
  if (start.status !== 200) throw httpFailure(start.status, start.text, 'Ao abrir o envio para a pasta do Drive');
  const session = start.headers.location;
  if (typeof session !== 'string' || !session) throw new DriveFailure('O Google aceitou o envio mas não devolveu o endereço da sessão.', 'unknown');
  const sent = await streamUpload(session, opts.file, opts.size);
  if (sent.status !== 200 && sent.status !== 201) throw httpFailure(sent.status, sent.text, 'Ao enviar o backup para o Drive');
  const created = JSON.parse(sent.text) as { id?: string };
  if (!created.id) throw new DriveFailure('O Drive não devolveu o id do arquivo enviado.', 'unknown');
  await confirmUploaded(opts.getToken, created.id, opts.size, endpoints);
  return { fileId: created.id };
}

/** Apaga de vez (não manda para a lixeira, que continuaria ocupando espaço por 30 dias). */
export async function deleteDriveFiles(getToken: TokenGetter, fileIds: string[], endpoints: DriveEndpoints = GOOGLE_ENDPOINTS): Promise<string[]> {
  if (fileIds.length === 0) return [];
  const token = await getToken();
  const deleted: string[] = [];
  for (const id of fileIds) {
    const res = await request(`${endpoints.api}/files/${encodeURIComponent(id)}?supportsAllDrives=true`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 204 || res.status === 200 || res.status === 404) deleted.push(id); // 404: já não existe, objetivo atingido
  }
  return deleted;
}

export async function downloadDriveFile(getToken: TokenGetter, fileId: string, dest: string, endpoints: DriveEndpoints = GOOGLE_ENDPOINTS): Promise<void> {
  const token = await getToken();
  const url = `${endpoints.api}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  await new Promise<void>((resolve, reject) => {
    const req = client(url).request(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, (res) => {
      if (res.statusCode !== 200) {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          if (text.length < MAX_BODY_CHARS) text += chunk;
        });
        res.on('end', () => reject(httpFailure(res.statusCode ?? 0, text, 'Ao baixar o backup do Drive')));
        return;
      }
      pipeline(res, createWriteStream(dest, { mode: 0o600 })).then(
        () => resolve(),
        (err: Error) => reject(new DriveFailure(`O download do backup foi interrompido: ${err.message}.`, 'network')),
      );
    });
    req.setTimeout(UPLOAD_TIMEOUT_MS, () => req.destroy(new Error('o download ficou parado por tempo demais')));
    req.on('error', (err) => reject(new DriveFailure(`Não foi possível falar com o Google Drive: ${err.message}.`, 'network')));
    req.end();
  });
}
