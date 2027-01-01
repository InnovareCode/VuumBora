/**
 * Armazenamento de documentos num DIRETÓRIO do próprio servidor (volume), mesmo contrato do S3: o app envia por URL
 * assinada (PUT) e o painel abre por URL assinada (GET), só que as duas são rotas desta API (`routes/files-route.ts`).
 *
 * O arquivo fica CIFRADO no disco (AES-256-GCM, com a chave do objeto como dado autenticado: um arquivo trocado de lugar
 * não abre). As chaves saem da `ADMIN_TOTP_ENCRYPTION_KEY` por HKDF: trocar aquela chave torna ilegíveis os arquivos
 * já guardados.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  assertStorageKey,
  assertUploadInput,
  assertUrlTtl,
  sha256Base64ToHex,
  sha256HexToBase64,
  type DocumentStorage,
  type PresignUploadInput,
  type PresignViewInput,
} from './document-storage.js';

export const FILES_ROUTE_PREFIX = '/v1/files/';

const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface VolumeDocumentStorageOptions {
  readonly dir: string;
  /** Origem pública desta API, sem barra no fim. */
  readonly publicUrl: string;
  /** 32 bytes. */
  readonly masterKey: Buffer;
  readonly now?: () => number;
}

export interface SignedQuery { readonly e?: unknown; readonly s?: unknown }
export type VolumePutResult = 'stored' | 'forbidden' | 'mismatch';
export type VolumeGetResult = { readonly body: Buffer; readonly contentType: string } | 'forbidden' | 'not_found';

export interface VolumeDocumentStorage extends DocumentStorage {
  readonly kind: 'volume';
  put(key: string, query: SignedQuery, headers: Readonly<Record<string, string | string[] | undefined>>, body: Buffer): Promise<VolumePutResult>;
  get(key: string, query: SignedQuery): Promise<VolumeGetResult>;
}

export function deriveKey(masterKey: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), `vuumbora:${purpose}`, 32));
}

export function sameSignature(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false;
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

const CONTENT_TYPES: Readonly<Record<string, string>> = { jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' };

export function createVolumeDocumentStorage(options: VolumeDocumentStorageOptions): VolumeDocumentStorage {
  const now = options.now ?? Date.now;
  const fileKey = deriveKey(options.masterKey, 'documentos-arquivo');
  const urlKey = deriveKey(options.masterKey, 'documentos-url');
  const sign = (...parts: readonly (string | number)[]) => createHmac('sha256', urlKey).update(parts.join('\n')).digest('base64url');
  const pathOf = (key: string): string => {
    assertStorageKey(key);
    return join(options.dir, ...key.split('/'));
  };
  const urlOf = (key: string, expires: number, signature: string) =>
    `${options.publicUrl}${FILES_ROUTE_PREFIX}${key}?e=${expires}&s=${signature}`;
  const stillValid = (value: unknown): value is string => typeof value === 'string' && /^\d{1,11}$/.test(value) && Number(value) * 1000 > now();

  async function read(key: string): Promise<Buffer | null> {
    let sealed: Buffer;
    try {
      sealed = await readFile(pathOf(key));
    } catch (err) {
      if ((err as { code?: string }).code === 'ENOENT') return null;
      throw err;
    }
    const decipher = createDecipheriv('aes-256-gcm', fileKey, sealed.subarray(0, IV_BYTES));
    decipher.setAAD(Buffer.from(key));
    decipher.setAuthTag(sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  }

  return {
    kind: 'volume',
    async presignUpload(input: PresignUploadInput) {
      assertUploadInput(input);
      const expires = Math.floor(now() / 1000) + input.ttlSeconds;
      return {
        url: urlOf(input.key, expires, sign('put', input.key, expires, input.contentType, input.sizeBytes, input.sha256Hex)),
        method: 'PUT',
        headers: {
          'Content-Type': input.contentType,
          'Content-Length': String(input.sizeBytes),
          'x-amz-checksum-sha256': sha256HexToBase64(input.sha256Hex),
        },
        expiresAt: new Date(expires * 1000),
      };
    },
    async presignView(input: PresignViewInput) {
      assertStorageKey(input.key);
      assertUrlTtl(input.ttlSeconds);
      const expires = Math.floor(now() / 1000) + input.ttlSeconds;
      return { url: urlOf(input.key, expires, sign('get', input.key, expires)), expiresAt: new Date(expires * 1000) };
    },
    async inspect(key) {
      const body = await read(key);
      return body && { sizeBytes: body.length, sha256Hex: createHash('sha256').update(body).digest('hex') };
    },
    read,
    async remove(key) {
      await rm(pathOf(key), { force: true });
    },
    async put(key, query, headers, body) {
      const contentType = String(headers['content-type'] ?? '');
      const sha256 = sha256Base64ToHex(typeof headers['x-amz-checksum-sha256'] === 'string' ? headers['x-amz-checksum-sha256'] : undefined);
      if (!stillValid(query.e) || sha256 === null) return 'forbidden';
      if (!sameSignature(query.s, sign('put', key, query.e, contentType, body.length, sha256))) return 'forbidden';
      if (createHash('sha256').update(body).digest('hex') !== sha256) return 'mismatch';
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', fileKey, iv);
      cipher.setAAD(Buffer.from(key));
      const sealed = Buffer.concat([cipher.update(body), cipher.final()]);
      const target = pathOf(key);
      const temporary = `${target}.${randomUUID()}.tmp`;
      await mkdir(dirname(target), { recursive: true });
      await writeFile(temporary, Buffer.concat([iv, cipher.getAuthTag(), sealed]), { mode: 0o600 });
      await rename(temporary, target);
      return 'stored';
    },
    async get(key, query) {
      if (!stillValid(query.e) || !sameSignature(query.s, sign('get', key, query.e))) return 'forbidden';
      const body = await read(key);
      return body ? { body, contentType: CONTENT_TYPES[key.slice(key.lastIndexOf('.') + 1)] ?? 'application/octet-stream' } : 'not_found';
    },
    close: async () => undefined,
  };
}
