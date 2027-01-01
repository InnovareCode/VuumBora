/**
 * Endereço da foto do motorista para o passageiro (docs/contrato-foto-motorista.md). É uma URL assinada desta API, e não a
 * do armazenamento: as do S3 mudam a cada leitura, e a corrida é lida em laço (a foto piscaria). Esta muda uma vez por
 * hora e vale de uma a duas. Serve também ao aviso do Android, que baixa a imagem sem sessão.
 */
import { createHmac } from 'node:crypto';
import { env } from '../env.js';
import { deriveKey, sameSignature } from './document-storage-volume.js';
import { twoFactorConfig } from './two-factor-config.js';

const WINDOW_SECONDS = 3600;
const signingKey = twoFactorConfig.encryptionKey && deriveKey(twoFactorConfig.encryptionKey, 'foto-motorista-url');

const sign = (key: Buffer, documentId: string, expires: string) =>
  createHmac('sha256', key).update(`${documentId}\n${expires}`).digest('base64url');

/** `undefined` sem foto aprovada ou sem `API_PUBLIC_URL`/chave: o app mostra as iniciais. */
export function driverPhotoUrl(documentId: string | null | undefined, nowMs: number = Date.now()): string | undefined {
  if (!documentId || !signingKey || !env.API_PUBLIC_URL) return undefined;
  const expires = String((Math.floor(nowMs / 1000 / WINDOW_SECONDS) + 2) * WINDOW_SECONDS);
  return `${env.API_PUBLIC_URL}/v1/driver-photos/${documentId}/${expires}/${sign(signingKey, documentId, expires)}.jpg`;
}

export function isValidDriverPhotoUrl(documentId: string, expires: string, signature: string, nowMs: number = Date.now()): boolean {
  return signingKey !== null && /^\d{1,11}$/.test(expires) && Number(expires) * 1000 > nowMs && sameSignature(signature, sign(signingKey, documentId, expires));
}
