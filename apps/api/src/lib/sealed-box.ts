/**
 * Caixa lacrada assimétrica dos segredos do backup (`docs/contrato-admin-backup.md`, "Segredos: caixa
 * lacrada"). A API só LACRA — nunca recebe a chave privada do serviço de backup, então nunca abre o
 * que ela mesma cifrou (defesa morre na camada HTTP se essa fronteira não for real: um `decrypt` aqui
 * seria o mesmo "a API não fala com o banco inteiro" quebrado por um atalho de código).
 *
 * Implementação espelhada em `apps/backup/src/sealed-box.ts` (abre e lacra), com o MESMO vetor de
 * teste em `docs/vetores/backup-sealed-box.json` — qualquer mudança de formato aqui tem que vir
 * acompanhada de um vetor novo, e as duas implementações têm de continuar concordando byte a byte.
 *
 * Formato `v1.<keyId>.<efêmera>.<iv>.<cifra+tag>` (tudo base64url, separado por `.`):
 *  - par X25519 efêmero, um por lacre (`generateKeyPairSync('x25519')`);
 *  - segredo compartilhado por ECDH (`diffieHellman`) entre a efêmera e a pública do destinatário;
 *  - chave AES-256 derivada por HKDF-SHA256: `salt = efêmera_pública || destinatário_pública`,
 *    `info = "vuumbora-backup:v1:<campo>"` — o campo entra na derivação, então um lacre feito para
 *    `backup_key` nunca abre como se fosse `google_code` mesmo com a mesma chave;
 *  - AES-256-GCM com `AAD = "<campo>"` (nunca o valor) — autentica o campo declarado sem expor nada;
 *  - `keyId` = 16 hex do SHA-256 da pública do destinatário (32 bytes crus) — identifica QUAL chave
 *    lacrou, sem carregar a chave inteira; o serviço usa para recusar um lacre de uma chave que já
 *    trocou (em vez de ler lixo de uma chave errada).
 */
import { createCipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from 'node:crypto';

export const SEALED_BOX_VERSION = 'v1';

/** Os únicos campos que esta caixa lacra (`docs/contrato-admin-backup.md`). O nome entra como AAD, literal — nunca o valor. */
export type SealedField = 'google_client_secret' | 'backup_key' | 'server_master_key' | 'google_code' | 'google_refresh_token';

function infoFor(field: SealedField): Buffer {
  return Buffer.from(`vuumbora-backup:v1:${field}`);
}

function requirePublicKeyLength(key: Buffer): void {
  if (key.length !== 32) throw new Error('chave pública X25519 deve ter 32 bytes crus');
}

/** 16 hex do SHA-256 da chave pública crua — ver cabeçalho do arquivo. */
export function sealedBoxKeyId(recipientPublicKey: Buffer): string {
  requirePublicKeyLength(recipientPublicKey);
  return createHash('sha256').update(recipientPublicKey).digest('hex').slice(0, 16);
}

function toX25519PublicKeyObject(raw: Buffer) {
  return createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: raw.toString('base64url') }, format: 'jwk' });
}

function rawPublicKeyOf(keyObject: KeyObject): Buffer {
  return Buffer.from((keyObject.export({ format: 'jwk' }) as { x: string }).x, 'base64url');
}

/**
 * Gera um par X25519 novo (32 bytes cada, crus). Só serve para o vetor de teste e para scripts que
 * simulam o serviço de backup — em produção quem gera o próprio par é `apps/backup`, no primeiro
 * boot; a API nunca gera a chave de ninguém além da efêmera de cada lacre.
 */
export function generateX25519KeyPair(): { readonly publicKey: Buffer; readonly privateKey: Buffer } {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const privJwk = privateKey.export({ format: 'jwk' }) as { d: string };
  return { publicKey: rawPublicKeyOf(publicKey), privateKey: Buffer.from(privJwk.d, 'base64url') };
}

/**
 * Lacra `plaintext` para quem tiver a privada de `recipientPublicKey` (32 bytes crus, X25519).
 * Aleatório por desenho (par efêmero + IV novos a cada chamada): o mesmo texto lacrado duas vezes
 * produz saídas diferentes — nunca comparar dois lacres para saber "é o mesmo segredo?".
 */
export function seal(plaintext: string, recipientPublicKey: Buffer, field: SealedField): string {
  requirePublicKeyLength(recipientPublicKey);
  const recipientKeyObject = toX25519PublicKeyObject(recipientPublicKey);

  const ephemeral = generateKeyPairSync('x25519');
  const ephemeralPublicRaw = rawPublicKeyOf(ephemeral.publicKey);

  const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipientKeyObject });
  const salt = Buffer.concat([ephemeralPublicRaw, recipientPublicKey]);
  const aesKey = Buffer.from(hkdfSync('sha256', shared, salt, infoFor(field), 32));

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', aesKey, iv);
  cipher.setAAD(Buffer.from(field));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);

  const keyId = sealedBoxKeyId(recipientPublicKey);
  return [SEALED_BOX_VERSION, keyId, ephemeralPublicRaw.toString('base64url'), iv.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

/**
 * Decodifica a chave pública do serviço (coluna `backup_service.public_key`) para os 32 bytes crus
 * que `seal()` espera. Aceita base64 e base64url (o formato exato de gravação é do serviço, que ainda
 * não existe nesta fatia — normaliza os dois para não depender de qual ele escolher).
 */
export function decodeServicePublicKey(value: string): Buffer {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const key = Buffer.from(normalized, 'base64');
  requirePublicKeyLength(key);
  return key;
}
