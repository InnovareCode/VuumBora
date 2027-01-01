/**
 * Atualizações dos apps (docs/atualizacao-dos-apps.md): arquivos e publicações num diretório do servidor (volume).
 *
 * A chave privada NUNCA está aqui. Toda publicação chega pronta e assinada pela máquina que publica, e só entra se a
 * assinatura conferir com o certificado público (`assets/atualizacoes.pem`). Os apps conferem de novo, com o mesmo
 * certificado dentro deles: servidor invadido não consegue entregar código aos celulares.
 *
 * Publicar é idempotente e em três passos: anuncia (devolve os arquivos que faltam), envia cada um, anuncia de novo e
 * ela entra no ar. Arquivo só é aceito se uma publicação assinada o citou, com o tamanho e o SHA-256 dela.
 */
import { createHash, createPublicKey, createVerify, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';

export const MAX_FILE_BYTES = 90 * 1024 * 1024;
const MAX_PENDING = 8;

const fileSchema = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().positive().max(MAX_FILE_BYTES),
  contentType: z.string().regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/).max(100),
});

const base = {
  /** Servidor de destino: a publicação do ambiente de teste não vale no oficial. */
  server: z.string().max(200),
  app: z.enum(['passenger', 'driver']),
  platform: z.literal('android'),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  createdAt: z.iso.datetime(),
};

export const releaseSchema = z.discriminatedUnion('kind', [
  /** Atualização silenciosa (código e imagens), para quem tem a parte nativa `runtime`. */
  z.strictObject({
    ...base,
    kind: z.literal('update'),
    runtime: z.string().regex(/^\d{1,6}$/),
    manifest: z.string().max(300_000),
    manifestSignature: z.string().regex(/^[A-Za-z0-9+/=]{100,1000}$/),
    files: z.array(fileSchema).min(1).max(400),
  }),
  /** App completo, para quem está numa parte nativa antiga. */
  z.strictObject({ ...base, kind: z.literal('apk'), runtime: z.string().regex(/^\d{1,6}$/), files: z.array(fileSchema).length(1) }),
  /** Abaixo de `version` o app pede para atualizar antes de continuar. */
  z.strictObject({ ...base, kind: z.literal('minimum') }),
]);
export type Release = z.infer<typeof releaseSchema>;
export type ReleaseFile = z.infer<typeof fileSchema>;
type UpdateRelease = Extract<Release, { kind: 'update' }>;
type ApkRelease = Extract<Release, { kind: 'apk' }>;
type MinimumRelease = Extract<Release, { kind: 'minimum' }>;

export type PublishResult =
  | { readonly ok: true; readonly live: boolean; readonly missing: readonly string[] }
  | { readonly ok: false; readonly reason: 'signature' | 'invalid' | 'server' | 'older' };
export type UploadResult = 'stored' | 'not_expected' | 'mismatch';

const filesOf = (release: Release): readonly ReleaseFile[] => (release.kind === 'minimum' ? [] : release.files);
const slotOf = (release: Release): string =>
  [release.app, release.platform, release.kind, ...(release.kind === 'update' ? [release.runtime] : [])].join('-');

interface Slot { readonly current: Release; readonly previous?: Release | undefined }

export class AppUpdateStore {
  private readonly slots = new Map<string, Slot>();
  private readonly pending = new Map<string, Release>();
  private readonly filesDir: string;
  private readonly slotsDir: string;

  constructor(
    dir: string,
    private readonly publicUrl: string,
    /** Certificado (ou chave pública) em PEM. */
    private readonly certificatePem: string,
  ) {
    this.filesDir = join(dir, 'files');
    this.slotsDir = join(dir, 'releases');
    mkdirSync(this.filesDir, { recursive: true });
    mkdirSync(this.slotsDir, { recursive: true });
    for (const name of readdirSync(this.slotsDir)) {
      if (!name.endsWith('.json')) continue;
      this.slots.set(name.slice(0, -5), JSON.parse(readFileSync(join(this.slotsDir, name), 'utf8')) as Slot);
    }
  }

  private verify(text: string, signature: string): boolean {
    try {
      return createVerify('RSA-SHA256').update(text, 'utf8').verify(createPublicKey(this.certificatePem), signature, 'base64');
    } catch {
      return false;
    }
  }

  publish(text: string, signature: string): PublishResult {
    if (!this.verify(text, signature)) return { ok: false, reason: 'signature' };
    let json: unknown;
    try { json = JSON.parse(text); } catch { return { ok: false, reason: 'invalid' }; }
    const parsed = releaseSchema.safeParse(json);
    if (!parsed.success) return { ok: false, reason: 'invalid' };
    const release = parsed.data;
    if (release.server !== this.publicUrl) return { ok: false, reason: 'server' };
    if (release.kind === 'update' && !this.verify(release.manifest, release.manifestSignature)) return { ok: false, reason: 'signature' };

    const slotName = slotOf(release);
    const slot = this.slots.get(slotName);
    // Anúncio antigo guardado por alguém não derruba a versão nova. O mesmo anúncio, repetido, responde igual.
    const age = slot ? Date.parse(release.createdAt) - Date.parse(slot.current.createdAt) : 1;
    if (age < 0) return { ok: false, reason: 'older' };

    const missing = filesOf(release).filter((file) => !existsSync(join(this.filesDir, file.sha256))).map((file) => file.sha256);
    if (missing.length > 0) {
      this.pending.set(slotName, release);
      if (this.pending.size > MAX_PENDING) this.pending.delete(this.pending.keys().next().value!);
      return { ok: true, live: false, missing };
    }
    this.pending.delete(slotName);
    if (age > 0) {
      const next: Slot = { current: release, previous: slot?.current };
      const target = join(this.slotsDir, `${slotName}.json`);
      writeFileSync(`${target}.tmp`, JSON.stringify(next));
      renameSync(`${target}.tmp`, target);
      this.slots.set(slotName, next);
      this.prune();
    }
    return { ok: true, live: true, missing: [] };
  }

  /** `length`: o `Content-Length`. Conferido antes de ler, e o Node nunca entrega mais bytes do que ele declara. */
  async upload(sha256: string, length: number, body: Readable): Promise<UploadResult> {
    const expected = [...this.pending.values()].flatMap(filesOf).find((file) => file.sha256 === sha256);
    if (!expected) return 'not_expected';
    if (length !== expected.size) return 'mismatch';
    const temporary = join(this.filesDir, `${randomUUID()}.tmp`);
    const hash = createHash('sha256');
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(body, measure, createWriteStream(temporary));
      if (hash.digest('hex') !== sha256) return 'mismatch';
      renameSync(temporary, join(this.filesDir, sha256));
      return 'stored';
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  update(app: string, platform: string, runtime: string): UpdateRelease | null {
    return (this.slots.get(`${app}-${platform}-update-${runtime}`)?.current as UpdateRelease | undefined) ?? null;
  }

  apk(app: string, platform: string): ApkRelease | null {
    return (this.slots.get(`${app}-${platform}-apk`)?.current as ApkRelease | undefined) ?? null;
  }

  minimum(app: string, platform: string): MinimumRelease | null {
    return (this.slots.get(`${app}-${platform}-minimum`)?.current as MinimumRelease | undefined) ?? null;
  }

  /** Só arquivo de publicação no ar (ou da anterior, que um celular pode estar baixando agora). */
  file(sha256: string): { readonly path: string; readonly file: ReleaseFile; readonly release: Release } | null {
    for (const slot of this.slots.values()) {
      for (const release of [slot.current, slot.previous]) {
        const file = release && filesOf(release).find((entry) => entry.sha256 === sha256);
        if (release && file) return { path: join(this.filesDir, sha256), file, release };
      }
    }
    return null;
  }

  /** Apaga do disco o que nenhuma publicação usa. Envio em andamento (menos de 1 h) fica. */
  private prune(): void {
    const used = new Set(
      [...[...this.slots.values()].flatMap((slot) => [slot.current, ...(slot.previous ? [slot.previous] : [])]), ...this.pending.values()]
        .flatMap((release) => filesOf(release).map((file) => file.sha256)),
    );
    for (const name of readdirSync(this.filesDir)) {
      if (used.has(name)) continue;
      const path = join(this.filesDir, name);
      if (Date.now() - statSync(path).mtimeMs > 3_600_000) rmSync(path, { force: true });
    }
  }
}
