/**
 * Arquivos por URL assinada, sem sessão (docs/contrato-foto-motorista.md):
 *   PUT/GET /v1/files/driver-docs/...                 documentos, quando o armazenamento é o volume do servidor
 *   GET     /v1/driver-photos/:documentId/:exp/:sig   foto aprovada do motorista, para o passageiro da corrida e o aviso
 * A assinatura vai na consulta ou no caminho; no log sai só o modelo da rota (ver `logLevel`/`pathnameOnly`).
 */
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { isUuid } from '../domain/driver-onboarding.js';
import { appPollIpLimit } from '../lib/account-rate-limit.js';
import type { DocumentStorageSetup } from '../lib/document-storage-config.js';
import { DOCUMENT_MAX_SIZE_BYTES, isValidStorageKey } from '../lib/document-storage.js';
import { FILES_ROUTE_PREFIX, type SignedQuery, type VolumeDocumentStorage } from '../lib/document-storage-volume.js';
import { isValidDriverPhotoUrl } from '../lib/driver-photo-url.js';
import { stripJpegMetadata } from '../lib/strip-jpeg-metadata.js';
import { describeErrorForLog } from '../lib/safe-error.js';

const failure = (code: string, message: string) => ({ ok: false as const, error: { code, message } });
const NOT_FOUND = failure('not_found', 'Arquivo não encontrado.');
const FORBIDDEN = failure('forbidden', 'Endereço inválido ou vencido.');

export async function registerFileRoutes(app: FastifyInstance, documents: () => Promise<DocumentStorageSetup | null>): Promise<void> {
  const volume = async (): Promise<VolumeDocumentStorage | null> => {
    const storage = (await documents())?.storage;
    return storage?.kind === 'volume' ? (storage as VolumeDocumentStorage) : null;
  };
  // `silent`: o caminho leva a assinatura, e quem a tem abre a imagem até ela vencer.
  const photoOptions = { ...appPollIpLimit(), logLevel: 'silent' as const };

  app.get<{ Params: { id: string; expires: string; file: string } }>('/v1/driver-photos/:id/:expires/:file', photoOptions, async (request, reply) => {
    const { id, expires, file } = request.params;
    if (!isUuid(id) || !file.endsWith('.jpg') || !isValidDriverPhotoUrl(id, expires, file.slice(0, -4))) return reply.code(404).send(NOT_FOUND);
    try {
      const found = await pool.query<{ storage_key: string }>(
        `SELECT storage_key FROM driver_documents WHERE id = $1 AND type_code = 'profile_photo' AND status = 'approved'`,
        [id],
      );
      const row = found.rows[0];
      const file = row ? await (await documents())?.storage.read(row.storage_key) : null;
      const body = file && stripJpegMetadata(file);
      if (!body) return reply.code(404).send(NOT_FOUND);
      return reply.header('Cache-Control', 'private, max-age=3600').header('Cross-Origin-Resource-Policy', 'cross-origin').type('image/jpeg').send(body);
    } catch (err) {
      app.log.error({ event: 'driver_photo_failed_internal', ...describeErrorForLog(err) });
      return reply.code(503).send(failure('unavailable', 'Serviço indisponível no momento.'));
    }
  });

  await app.register(async (files) => {
    files.removeAllContentTypeParsers();
    files.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: DOCUMENT_MAX_SIZE_BYTES }, (_request, body, done) => done(null, body));
    files.addHook('onRequest', (_request, reply, done) => {
      reply.header('Cache-Control', 'no-store').header('Cross-Origin-Resource-Policy', 'cross-origin');
      done();
    });

    files.put<{ Params: { '*': string }; Querystring: SignedQuery }>(`${FILES_ROUTE_PREFIX}*`, { ...appPollIpLimit(), bodyLimit: DOCUMENT_MAX_SIZE_BYTES }, async (request, reply) => {
      const storage = await volume();
      const key = request.params['*'];
      if (!storage || !isValidStorageKey(key)) return reply.code(404).send(NOT_FOUND);
      const result = await storage.put(key, request.query, request.headers, Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0));
      if (result === 'stored') return reply.code(200).send();
      return result === 'forbidden' ? reply.code(403).send(FORBIDDEN) : reply.code(400).send(failure('mismatch', 'O arquivo não chegou completo.'));
    });

    files.get<{ Params: { '*': string }; Querystring: SignedQuery }>(`${FILES_ROUTE_PREFIX}*`, appPollIpLimit(), async (request, reply) => {
      const storage = await volume();
      const key = request.params['*'];
      if (!storage || !isValidStorageKey(key)) return reply.code(404).send(NOT_FOUND);
      const result = await storage.get(key, request.query);
      if (result === 'forbidden') return reply.code(403).send(FORBIDDEN);
      if (result === 'not_found') return reply.code(404).send(NOT_FOUND);
      return reply.type(result.contentType).header('Content-Disposition', 'inline').send(result.body);
    });
  });
}
