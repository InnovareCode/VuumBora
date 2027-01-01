/**
 * Atualizações dos apps (docs/atualizacao-dos-apps.md). Leitura pública: o app consulta ao abrir, antes do login.
 * Escrita sem sessão: quem autoriza é a assinatura do conteúdo (`store.ts`).
 *
 * Desligado enquanto `APP_UPDATES_DIR`/`APP_UPDATES_PUBLIC_URL` não existirem: "nada novo" para o app, 503 para quem publica.
 */
import { createReadStream, readFileSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { env } from '../env.js';
import { appPollIpLimit } from '../lib/account-rate-limit.js';
import { rateLimitKey } from '../lib/ip-bucket.js';
import { AppUpdateStore, MAX_FILE_BYTES } from './store.js';

export const RELEASE_CONTENT_TYPE = 'application/vnd.vuumbora.release+json';

export function appUpdatesFromEnv(log: { error(data: object): void }): AppUpdateStore | null {
  if (!env.APP_UPDATES_DIR || !env.APP_UPDATES_PUBLIC_URL) return null;
  try {
    return new AppUpdateStore(env.APP_UPDATES_DIR, env.APP_UPDATES_PUBLIC_URL, readFileSync(new URL('../../assets/atualizacoes.pem', import.meta.url), 'utf8'));
  } catch (err) {
    log.error({ event: 'app_updates_unavailable', code: (err as NodeJS.ErrnoException).code ?? 'unknown' });
    return null;
  }
}

const appParam = z.object({ app: z.enum(['passenger', 'driver']) });
const fileParam = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) });

const notFound = (reply: FastifyReply) => reply.code(404).send({ ok: false, error: { code: 'not_found', message: 'Não encontrado.' } });
const switchedOff = (reply: FastifyReply) => reply.code(503).send({ ok: false, error: { code: 'unavailable', message: 'Atualizações desligadas neste servidor.' } });

export async function registerAppUpdateRoutes(app: FastifyInstance, store: AppUpdateStore | null): Promise<void> {
  app.get('/v1/app-updates/:app/status', appPollIpLimit(), async (request, reply) => {
    const params = appParam.safeParse(request.params);
    if (!params.success) return notFound(reply);
    const apk = store?.apk(params.data.app, 'android') ?? null;
    reply.header('Cache-Control', 'no-store');
    return reply.send({
      ok: true,
      data: {
        minimumVersion: store?.minimum(params.data.app, 'android')?.version ?? null,
        apk: apk && { version: apk.version, runtime: apk.runtime, url: `${apk.server}/v1/app-updates/files/${apk.files[0]!.sha256}` },
      },
    });
  });

  // Protocolo do `expo-updates`, versão 1: o corpo é o texto assinado, byte a byte. 204 = nada novo.
  app.get('/v1/app-updates/:app/manifest', appPollIpLimit(), async (request, reply) => {
    const params = appParam.safeParse(request.params);
    if (!params.success) return notFound(reply);
    reply.header('expo-protocol-version', '1').header('expo-sfv-version', '0').header('Cache-Control', 'private, max-age=0');
    const header = (name: string) => String(request.headers[name] ?? '');
    const release = store?.update(params.data.app, header('expo-platform'), header('expo-runtime-version'));
    if (!release) return reply.code(204).send();
    return reply
      .header('expo-signature', `sig="${release.manifestSignature}", keyid="main", alg="rsa-v1_5-sha256"`)
      .type('application/expo+json')
      .send(release.manifest);
  });

  app.get('/v1/app-updates/files/:sha256', appPollIpLimit(), async (request, reply) => {
    const params = fileParam.safeParse(request.params);
    const found = params.success ? store?.file(params.data.sha256) : null;
    if (!found) return notFound(reply);
    reply.header('Cache-Control', 'public, max-age=31536000, immutable').header('Vary', 'Accept-Encoding').type(found.file.contentType);
    if (found.release.kind === 'apk') {
      const name = found.release.app === 'driver' ? 'motorista' : 'passageiro';
      reply.header('Content-Disposition', `attachment; filename="vuumbora-${name}-${found.release.version}.apk"`);
    }
    const stream = createReadStream(found.path);
    // O código do app cai para menos da metade: é dado móvel de quem está na rua. Imagem e APK já são comprimidos.
    if (found.file.contentType === 'application/javascript' && /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''))) {
      const gzip = createGzip();
      stream.on('error', (err) => gzip.destroy(err));
      return reply.header('Content-Encoding', 'gzip').send(stream.pipe(gzip));
    }
    return reply.header('Content-Length', found.file.size).send(stream);
  });

  const publishLimit = { rateLimit: { max: env.APP_UPDATES_PUBLISH_RATE_LIMIT_MAX, timeWindow: '1 minute', keyGenerator: rateLimitKey } };
  await app.register(async (publishing) => {
    publishing.addContentTypeParser(RELEASE_CONTENT_TYPE, { parseAs: 'string', bodyLimit: 512 * 1024 }, (_request, body, done) => done(null, body));
    publishing.addContentTypeParser('application/octet-stream', { bodyLimit: MAX_FILE_BYTES }, (_request, payload, done) => done(null, payload));

    publishing.post('/v1/app-updates/releases', { config: publishLimit, bodyLimit: 512 * 1024 }, async (request, reply) => {
      if (!store) return switchedOff(reply);
      const result = store.publish(typeof request.body === 'string' ? request.body : '', String(request.headers['x-release-signature'] ?? ''));
      if (!result.ok) {
        request.log.warn({ event: 'app_update_rejected', reason: result.reason });
        return reply.code(result.reason === 'signature' ? 403 : 409).send({ ok: false, error: { code: result.reason, message: 'Publicação recusada.' } });
      }
      if (result.live) request.log.info({ event: 'app_update_live' });
      return reply.send({ ok: true, data: { live: result.live, missing: result.missing } });
    });

    publishing.put('/v1/app-updates/files/:sha256', { config: publishLimit, bodyLimit: MAX_FILE_BYTES }, async (request, reply) => {
      if (!store) return switchedOff(reply);
      const params = fileParam.safeParse(request.params);
      const body = request.body as Readable | undefined;
      const result = params.success && typeof body?.pipe === 'function' ? await store.upload(params.data.sha256, Number(request.headers['content-length']), body) : 'not_expected';
      if (result === 'stored') return reply.send({ ok: true, data: { stored: true } });
      return reply.code(result === 'mismatch' ? 400 : 404).send({ ok: false, error: { code: result, message: 'Arquivo recusado.' } });
    });
  });
}
