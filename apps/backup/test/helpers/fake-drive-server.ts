/**
 * Google Drive + OAuth falsos, num servidor HTTP local (`node:http`), só para os testes: upload,
 * listagem, exclusão, token revogado, "sem espaço" (quota). Os módulos de produção (`drive.ts`,
 * `drive-oauth.ts`) recebem os endpoints deste servidor via `endpoints`/`OAuthEndpoints` —
 * nenhuma chamada real ao Google acontece nos testes.
 */
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { DriveEndpoints } from '../../src/drive.js';
import type { OAuthEndpoints } from '../../src/drive-oauth.js';

type FileRecord = { id: string; name: string; parents: string[]; createdTime: string; size: number; trashed: boolean; isFolder: boolean; data?: Buffer };

export class FakeDriveServer {
  private readonly server: http.Server;
  private readonly files = new Map<string, FileRecord>();
  private readonly sessions = new Map<string, { metadata: { name: string; parents: string[] } }>();
  private readonly validRefreshTokens = new Set<string>();
  private readonly validAccessTokens = new Set<string>();
  port = 0;
  /** Liga para simular "sem espaço" na próxima subida. */
  quotaExceeded = false;
  /** Liga para simular "o Drive diz que o arquivo chegou com outro tamanho" (upload que se perdeu na metade, sem erro de transporte). */
  corruptSizeOnConfirm = false;
  email = 'dono@exemplo.com';
  /** Quantas chamadas de upload (PUT final) aconteceram — para os testes provarem retry/contagem quando precisarem. */
  uploadCount = 0;

  constructor() {
    this.server = http.createServer((req, res) => this.handle(req, res));
  }

  async listen(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const addr = this.server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : 0;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  driveEndpoints(): DriveEndpoints {
    return { api: `http://127.0.0.1:${this.port}/drive/v3`, apiUpload: `http://127.0.0.1:${this.port}/upload/drive/v3` };
  }
  oauthEndpoints(): OAuthEndpoints {
    return { token: `http://127.0.0.1:${this.port}/token`, revoke: `http://127.0.0.1:${this.port}/revoke`, about: `http://127.0.0.1:${this.port}/about` };
  }

  /** Revoga este refresh token: a próxima renovação devolve `invalid_grant`. */
  revoke(refreshToken: string): void {
    this.validRefreshTokens.delete(refreshToken);
  }

  issueRefreshToken(): string {
    const token = `refresh-${randomUUID()}`;
    this.validRefreshTokens.add(token);
    return token;
  }

  seedFile(name: string, folderId: string, createdTime: string, size = 1000): string {
    const id = `file-${randomUUID()}`;
    this.files.set(id, { id, name, parents: [folderId], createdTime, size, trashed: false, isFolder: false });
    return id;
  }

  listFiles(): FileRecord[] {
    return [...this.files.values()];
  }

  private async body(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  private authToken(req: IncomingMessage): string | null {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return null;
    return header.slice('Bearer '.length);
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);
      const path = url.pathname;

      if (path === '/token' && req.method === 'POST') {
        const form = new URLSearchParams((await this.body(req)).toString('utf8'));
        const grantType = form.get('grant_type');
        if (grantType === 'authorization_code') {
          const code = form.get('code');
          if (!code) return this.json(res, 400, { error: 'invalid_grant', error_description: 'código ausente' });
          const accessToken = `access-${randomUUID()}`;
          const refreshToken = this.issueRefreshToken();
          this.validAccessTokens.add(accessToken);
          return this.json(res, 200, { access_token: accessToken, refresh_token: refreshToken, expires_in: 3600 });
        }
        if (grantType === 'refresh_token') {
          const refreshToken = form.get('refresh_token') ?? '';
          if (!this.validRefreshTokens.has(refreshToken)) return this.json(res, 400, { error: 'invalid_grant', error_description: 'refresh token revogado ou desconhecido' });
          const accessToken = `access-${randomUUID()}`;
          this.validAccessTokens.add(accessToken);
          return this.json(res, 200, { access_token: accessToken, expires_in: 3600 });
        }
        return this.json(res, 400, { error: 'unsupported_grant_type' });
      }

      if (path === '/revoke' && req.method === 'POST') {
        return this.json(res, 200, {});
      }

      if (path === '/about' && req.method === 'GET') {
        return this.json(res, 200, { user: { emailAddress: this.email } });
      }

      if (path === '/drive/v3/files' && req.method === 'GET') {
        const q = url.searchParams.get('q') ?? '';
        const parentMatch = q.match(/'([^']+)' in parents/);
        const nameContainsMatch = q.match(/name contains '([^']+)'/);
        const nameEqualsMatch = q.match(/name = '([^']+)'/);
        let list = [...this.files.values()].filter((f) => !f.trashed);
        if (parentMatch) list = list.filter((f) => f.parents.includes(parentMatch[1]!));
        if (nameContainsMatch) list = list.filter((f) => f.name.includes(nameContainsMatch[1]!));
        if (nameEqualsMatch) list = list.filter((f) => f.name === nameEqualsMatch[1]);
        list.sort((a, b) => a.createdTime.localeCompare(b.createdTime));
        return this.json(res, 200, { files: list.map((f) => ({ id: f.id, name: f.name, createdTime: f.createdTime, size: String(f.size) })) });
      }

      if (path === '/drive/v3/files' && req.method === 'POST') {
        const meta = JSON.parse((await this.body(req)).toString('utf8')) as { name: string; mimeType: string };
        const id = `folder-${randomUUID()}`;
        this.files.set(id, { id, name: meta.name, parents: [], createdTime: new Date().toISOString(), size: 0, trashed: false, isFolder: true });
        return this.json(res, 200, { id });
      }

      const fileMatch = path.match(/^\/drive\/v3\/files\/([^/]+)$/);
      if (fileMatch && req.method === 'GET') {
        const file = this.files.get(fileMatch[1]!);
        if (!file) return this.json(res, 404, { error: { errors: [{ reason: 'notFound', message: 'não encontrado' }] } });
        if (url.searchParams.get('alt') === 'media') {
          const body = file.data ?? Buffer.alloc(file.size, 7); // seedFile (sem conteúdo real) cai no preenchimento fixo
          res.writeHead(200, { 'Content-Length': body.length });
          return void res.end(body);
        }
        const reportedSize = this.corruptSizeOnConfirm ? file.size + 999 : file.size;
        return this.json(res, 200, { id: file.id, name: file.name, size: String(reportedSize), trashed: file.trashed, mimeType: file.isFolder ? 'application/vnd.google-apps.folder' : 'application/octet-stream', capabilities: { canAddChildren: true } });
      }
      if (fileMatch && req.method === 'DELETE') {
        const existed = this.files.delete(fileMatch[1]!);
        return void res.writeHead(existed ? 204 : 404).end();
      }

      if (path === '/upload/drive/v3/files' && req.method === 'POST' && url.searchParams.get('uploadType') === 'resumable') {
        const metadata = JSON.parse((await this.body(req)).toString('utf8')) as { name: string; parents: string[] };
        const sessionId = randomUUID();
        this.sessions.set(sessionId, { metadata });
        res.writeHead(200, { Location: `http://127.0.0.1:${this.port}/upload-session/${sessionId}` });
        return void res.end();
      }

      const sessionMatch = path.match(/^\/upload-session\/([^/]+)$/);
      if (sessionMatch && req.method === 'PUT') {
        const session = this.sessions.get(sessionMatch[1]!);
        if (!session) return this.json(res, 404, { error: { errors: [{ reason: 'notFound' }] } });
        const data = await this.body(req);
        this.uploadCount += 1;
        if (this.quotaExceeded) {
          return this.json(res, 403, { error: { errors: [{ reason: 'storageQuotaExceeded', message: 'The user has exceeded their Drive storage quota.' }] } });
        }
        const id = `file-${randomUUID()}`;
        this.files.set(id, { id, name: session.metadata.name, parents: session.metadata.parents, createdTime: new Date().toISOString(), size: data.length, trashed: false, isFolder: false, data });
        this.sessions.delete(sessionMatch[1]!);
        return this.json(res, 200, { id });
      }

      this.json(res, 404, { error: { errors: [{ reason: 'notFound', message: `rota falsa sem tratamento: ${req.method} ${path}` }] } });
    } catch (error) {
      this.json(res, 500, { error: { message: (error as Error).message } });
    }
  }
}
