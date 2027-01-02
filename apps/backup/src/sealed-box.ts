/**
 * Caixa lacrada (docs/contrato-admin-backup.md §Segredos). A API lacra segredos do backup com a
 * chave PÚBLICA deste serviço; só a privada, que nunca sai deste processo, abre.
 *
 * Formato: `v1.<keyId>.<efêmera>.<iv>.<cifra+tag>` (cada campo em base64url, exceto `v1` e `keyId`):
 *   - par X25519 efêmero por chamada de `seal`;
 *   - segredo compartilhado = ECDH(efêmera privada, pública do destinatário);
 *   - chave de cifra = HKDF-SHA256(segredo compartilhado, salt = efêmera pública || pública do
 *     destinatário, info = `vuumbora-backup:v1:<campo>`, 32 bytes);
 *   - AES-256-GCM com AAD = `<campo>` (o NOME do campo, ex.: "backup_key" — amarra o texto cifrado
 *     ao campo: mover um valor lacrado para outra coluna falha a abrir, em vez de abrir errado em
 *     silêncio);
 *   - `keyId` = 16 hex dos 8 primeiros bytes do SHA-256 da chave pública crua (32 bytes).
 *
 * Implementação espelhada em `apps/api/src/lib/sealed-box.ts` (só lacra: a API nunca abre). Vetor de
 * teste compartilhado: `docs/vetores/backup-sealed-box.json` (gerado pela implementação da API;
 * prova que as duas leem o MESMO formato). Mudar este formato é mudar o prefixo `v1`.
 *
 * Chaves X25519 aqui sempre em bytes crus (32 bytes), guardadas/transmitidas em base64url. A
 * conversão para `KeyObject` do Node usa JWK (OKP) porque esta versão do Node não suporta
 * `export({format:'raw'})` para X25519 — ver `rawPublicKeyObject`/`rawPrivateKeyObject`.
 */
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID_BYTES = 8; // 16 hex

export class SealedBoxError extends Error {
  constructor(
    message: string,
    readonly code: 'MALFORMED' | 'UNSUPPORTED_VERSION' | 'WRONG_KEY' | 'AUTH_FAILED',
  ) {
    super(message);
    this.name = 'SealedBoxError';
  }
}

export type ServiceKeyPair = { publicKey: Buffer; privateKey: Buffer };

/** Gera um par X25519 novo, em bytes crus (32 bytes cada). */
export function generateServiceKeyPair(): ServiceKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const pubJwk = publicKey.export({ format: 'jwk' }) as { x: string };
  const privJwk = privateKey.export({ format: 'jwk' }) as { x: string; d: string };
  return { publicKey: Buffer.from(pubJwk.x, 'base64url'), privateKey: Buffer.from(privJwk.d, 'base64url') };
}

function rawPublicKeyObject(pubRaw: Buffer): KeyObject {
  return createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: pubRaw.toString('base64url') }, format: 'jwk' });
}

function rawPrivateKeyObject(privRaw: Buffer, pubRaw: Buffer): KeyObject {
  return createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', d: privRaw.toString('base64url'), x: pubRaw.toString('base64url') }, format: 'jwk' });
}

/** 16 hex do SHA-256 da chave pública crua (32 bytes). Identifica qual par de chaves lacrou um valor. */
export function keyIdOf(publicKeyRaw: Buffer): string {
  return createHash('sha256').update(publicKeyRaw).digest('hex').slice(0, KEY_ID_BYTES * 2);
}

function assertPublicKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new SealedBoxError('Chave pública X25519 precisa ter 32 bytes.', 'MALFORMED');
}
function assertPrivateKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new SealedBoxError('Chave privada X25519 precisa ter 32 bytes.', 'MALFORMED');
}

/** Lacra `plaintext` para quem tem a privada correspondente a `recipientPublicKey`. `field` vira AAD. */
export function seal(field: string, plaintext: string | Buffer, recipientPublicKey: Buffer): string {
  assertPublicKey(recipientPublicKey);
  const recipientPubKO = rawPublicKeyObject(recipientPublicKey);
  const { publicKey: ephPub, privateKey: ephPriv } = generateServiceKeyPair();
  const ephPrivKO = rawPrivateKeyObject(ephPriv, ephPub);
  const shared = diffieHellman({ privateKey: ephPrivKO, publicKey: recipientPubKO });
  const salt = Buffer.concat([ephPub, recipientPublicKey]);
  const info = Buffer.from(`vuumbora-backup:v1:${field}`, 'utf8');
  const key = Buffer.from(hkdfSync('sha256', shared, salt, info, 32));
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(field, 'utf8'));
  const data = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  const keyId = keyIdOf(recipientPublicKey);
  return [VERSION, keyId, ephPub.toString('base64url'), iv.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

/** Abre um valor lacrado com a chave privada do serviço. `field` tem de ser o MESMO usado ao lacrar. */
export function open(field: string, sealed: string, recipientPrivateKey: Buffer, recipientPublicKey: Buffer): Buffer {
  assertPrivateKey(recipientPrivateKey);
  assertPublicKey(recipientPublicKey);
  const parts = sealed.split('.');
  if (parts.length !== 5) throw new SealedBoxError('Valor lacrado mal formado (esperava 5 partes separadas por ".").', 'MALFORMED');
  const [version, keyId, ephPubB64, ivB64, cipherB64] = parts as [string, string, string, string, string];
  if (version !== VERSION) throw new SealedBoxError(`Versão "${version}" não suportada (só "${VERSION}").`, 'UNSUPPORTED_VERSION');
  const expectedKeyId = keyIdOf(recipientPublicKey);
  if (keyId !== expectedKeyId) {
    throw new SealedBoxError(`Lacrado com a chave ${keyId}, e a chave deste serviço é a ${expectedKeyId}: chave errada.`, 'WRONG_KEY');
  }
  let ephPub: Buffer, iv: Buffer, cipherAndTag: Buffer;
  try {
    ephPub = Buffer.from(ephPubB64, 'base64url');
    iv = Buffer.from(ivB64, 'base64url');
    cipherAndTag = Buffer.from(cipherB64, 'base64url');
  } catch {
    throw new SealedBoxError('Valor lacrado mal formado (base64url inválido).', 'MALFORMED');
  }
  if (ephPub.length !== 32 || iv.length !== IV_BYTES || cipherAndTag.length < TAG_BYTES) {
    throw new SealedBoxError('Valor lacrado mal formado (tamanho de campo inválido).', 'MALFORMED');
  }
  const privKO = rawPrivateKeyObject(recipientPrivateKey, recipientPublicKey);
  const ephPubKO = rawPublicKeyObject(ephPub);
  const shared = diffieHellman({ privateKey: privKO, publicKey: ephPubKO });
  const salt = Buffer.concat([ephPub, recipientPublicKey]);
  const info = Buffer.from(`vuumbora-backup:v1:${field}`, 'utf8');
  const key = Buffer.from(hkdfSync('sha256', shared, salt, info, 32));
  const ciphertext = cipherAndTag.subarray(0, cipherAndTag.length - TAG_BYTES);
  const tag = cipherAndTag.subarray(cipherAndTag.length - TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(field, 'utf8'));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new SealedBoxError('Falha ao autenticar o valor lacrado (campo errado, chave errada ou adulterado).', 'AUTH_FAILED');
  }
}

/** Abre e devolve como texto UTF-8 — o caso comum (todos os campos lacrados do contrato são texto). */
export function openText(field: string, sealed: string, recipientPrivateKey: Buffer, recipientPublicKey: Buffer): string {
  return open(field, sealed, recipientPrivateKey, recipientPublicKey).toString('utf8');
}
