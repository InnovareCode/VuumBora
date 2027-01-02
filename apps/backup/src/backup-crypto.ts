import { createCipheriv, createDecipheriv, createHash, randomBytes, type DecipherGCM } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Cifra do arquivo de backup (`.vbk`), em fluxo (o tar pode ter gigas: nada aqui carrega o
 * arquivo inteiro na memória). Mesma construção do `backup-postgres.sh`/InnoChat, adaptada ao
 * cabeçalho do contrato (docs/contrato-admin-backup.md §Cópia).
 *
 * FORMATO (versão 1):
 *   bytes  0..4   "VBBKP"              marca do formato
 *   byte   5      0x01                 versão
 *   bytes  6..9   impressão digital    4 primeiros bytes do sha256 da chave (8 hex na tela)
 *   bytes 10..21  IV                   12 bytes aleatórios, um por arquivo
 *   bytes 22..    texto cifrado        AES-256-GCM, do tar inteiro (manifesto+banco+documentos+chaves)
 *   últimos 16    tag de autenticação  só confere no fim: arquivo adulterado ou cortado é reprovado
 *
 * O cabeçalho (marca, versão, impressão digital, IV) é o AAD: trocar a impressão digital no
 * arquivo também reprova. A chave de backup NUNCA entra no arquivo.
 *
 * `scripts/backup/abrir-copia.mjs` implementa o MESMO formato sem depender do workspace (roda só
 * com Node). Mudar aqui sem mudar lá quebra a abertura manual — o teste de interoperabilidade
 * (`backup-crypto.test.ts`) chama os dois contra o mesmo arquivo.
 */

const MAGIC = Buffer.from('VBBKP', 'latin1');
const VERSION = 1;
const FINGERPRINT_BYTES = 4;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AAD_BYTES = MAGIC.length + 1 + FINGERPRINT_BYTES;
export const HEADER_BYTES = AAD_BYTES + IV_BYTES;
export const KEY_BYTES = 32;
/** Limite do GCM com um IV só: 2^36 - 32 bytes. */
const MAX_PLAINTEXT_BYTES = 2 ** 36 - 64;

export type BackupCryptoErrorCode = 'NOT_ENCRYPTED' | 'UNSUPPORTED_VERSION' | 'WRONG_KEY' | 'AUTH_FAILED' | 'TRUNCATED' | 'BAD_KEY' | 'TOO_BIG';

export class BackupCryptoError extends Error {
  constructor(
    message: string,
    readonly code: BackupCryptoErrorCode,
    readonly fileFingerprint?: string,
  ) {
    super(message);
    this.name = 'BackupCryptoError';
  }
}

export function generateBackupKey(): Buffer {
  return randomBytes(KEY_BYTES);
}

/** Impressão digital: 8 hex do sha256 da chave. Só identifica "é esta chave?", não revela a chave. */
export function keyFingerprint(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, FINGERPRINT_BYTES * 2);
}

function assertKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) throw new BackupCryptoError('A chave de backup precisa ter 32 bytes.', 'BAD_KEY');
}

function buildHeader(key: Buffer, iv: Buffer): Buffer {
  const fp = createHash('sha256').update(key).digest().subarray(0, FINGERPRINT_BYTES);
  return Buffer.concat([MAGIC, Buffer.from([VERSION]), fp, iv]);
}

/** Transform que cifra: emite cabeçalho, texto cifrado e, no fim, a tag. */
export function createEncryptStream(key: Buffer): Transform {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const header = buildHeader(key, iv);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(header.subarray(0, AAD_BYTES));
  let started = false;
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      try {
        total += chunk.length;
        if (total > MAX_PLAINTEXT_BYTES) throw new BackupCryptoError('O pacote passa do limite de 64 GiB por arquivo cifrado.', 'TOO_BIG');
        if (!started) {
          this.push(header);
          started = true;
        }
        cb(null, cipher.update(chunk));
      } catch (error) {
        cb(error as Error);
      }
    },
    flush(cb) {
      try {
        if (!started) this.push(header);
        this.push(cipher.final());
        this.push(cipher.getAuthTag());
        cb();
      } catch (error) {
        cb(error as Error);
      }
    },
  });
}

/** Transform que decifra. Segura os últimos 16 bytes (a tag) até o fim; o `flush` confere. */
export function createDecryptStream(key: Buffer): Transform {
  assertKey(key);
  const expectedFingerprint = keyFingerprint(key);
  let head: Buffer = Buffer.alloc(0);
  let tail: Buffer = Buffer.alloc(0);
  let decipher: DecipherGCM | null = null;

  function open(): void {
    const magic = head.subarray(0, MAGIC.length);
    if (!magic.equals(MAGIC)) {
      throw new BackupCryptoError('Este arquivo não é uma cópia cifrada do VuumBora (a marca do formato não bate).', 'NOT_ENCRYPTED');
    }
    const version = head[MAGIC.length];
    const fileFingerprint = head.subarray(MAGIC.length + 1, AAD_BYTES).toString('hex');
    if (version !== VERSION) {
      throw new BackupCryptoError(`Esta cópia usa a versão ${version} do formato, e esta versão do serviço só abre a ${VERSION}.`, 'UNSUPPORTED_VERSION', fileFingerprint);
    }
    if (fileFingerprint !== expectedFingerprint) {
      throw new BackupCryptoError(
        `Chave errada: esta cópia foi cifrada com a chave de impressão digital ${fileFingerprint}, e a chave informada é a ${expectedFingerprint}.`,
        'WRONG_KEY',
        fileFingerprint,
      );
    }
    decipher = createDecipheriv('aes-256-gcm', key, head.subarray(AAD_BYTES, HEADER_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(head.subarray(0, AAD_BYTES));
  }

  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      try {
        let data: Buffer = chunk;
        if (!decipher) {
          head = Buffer.concat([head, chunk]);
          const probe = head.subarray(0, Math.min(head.length, MAGIC.length));
          if (!probe.equals(MAGIC.subarray(0, probe.length))) open();
          if (head.length < HEADER_BYTES) return cb();
          open();
          data = head.subarray(HEADER_BYTES);
          head = Buffer.alloc(0);
        }
        tail = Buffer.concat([tail, data]);
        if (tail.length > TAG_BYTES) {
          const release = tail.subarray(0, tail.length - TAG_BYTES);
          tail = tail.subarray(tail.length - TAG_BYTES);
          cb(null, decipher!.update(release));
        } else {
          cb();
        }
      } catch (error) {
        cb(error as Error);
      }
    },
    flush(cb) {
      try {
        if (!decipher) {
          const probe = head.subarray(0, Math.min(head.length, MAGIC.length));
          if (probe.length === 0 || !probe.equals(MAGIC.subarray(0, probe.length))) open();
          throw new BackupCryptoError('O arquivo está cortado: termina antes do fim do cabeçalho.', 'TRUNCATED');
        }
        if (tail.length < TAG_BYTES) throw new BackupCryptoError('O arquivo está cortado: falta o final, onde fica a prova de integridade.', 'TRUNCATED');
        decipher.setAuthTag(tail);
        try {
          cb(null, decipher.final());
        } catch {
          throw new BackupCryptoError('Falha na verificação: o arquivo foi alterado, está corrompido ou está incompleto. Não use esta cópia.', 'AUTH_FAILED');
        }
      } catch (error) {
        cb(error as Error);
      }
    },
  });
}

async function removeQuietly(file: string): Promise<void> {
  await fs.rm(file, { force: true }).catch(() => undefined);
}

/** Cifra `source` para `dest` (0600). Em erro, apaga o que escreveu. */
export async function encryptFile(source: string, dest: string, key: Buffer): Promise<void> {
  try {
    await pipeline(createReadStream(source), createEncryptStream(key), createWriteStream(dest, { mode: 0o600 }));
  } catch (error) {
    await removeQuietly(dest);
    throw error;
  }
}

/** Decifra `source` para `dest` (0600) e SÓ DEPOIS de a tag conferir devolve. Em erro apaga o destino. */
export async function decryptFile(source: string, dest: string, key: Buffer): Promise<void> {
  try {
    await pipeline(createReadStream(source), createDecryptStream(key), createWriteStream(dest, { mode: 0o600 }));
  } catch (error) {
    await removeQuietly(dest);
    throw error;
  }
}

/** Lê só o cabeçalho: devolve a impressão digital da chave do arquivo, ou `null` se não for nosso formato. */
export async function readBackupFileFingerprint(file: string): Promise<string | null> {
  const handle = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await handle.read(buf, 0, HEADER_BYTES, 0);
    if (bytesRead < HEADER_BYTES || !buf.subarray(0, MAGIC.length).equals(MAGIC)) return null;
    return buf.subarray(MAGIC.length + 1, AAD_BYTES).toString('hex');
  } finally {
    await handle.close();
  }
}
