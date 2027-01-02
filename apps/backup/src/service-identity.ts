/**
 * Identidade do serviço (docs/contrato-admin-backup.md §Segredos): par X25519 gerado no primeiro
 * boot. A privada fica SÓ no disco do contêiner (`<BACKUPS_DIR>/.service-key`, 0600); a pública vai
 * para `backup_service.public_key` — é para ela que a API lacra os segredos do backup.
 *
 * Perder o arquivo da privada = perder o acesso a TUDO que já foi lacrado com a pública antiga
 * (client secret do Google, chave de backup, refresh token, server master key): a tela volta a
 * pedir tudo de novo (`missing` inteiro), o que é exatamente o efeito de segurança desejado — nunca
 * gerar uma chave nova "por baixo" sem o dono perceber.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { generateServiceKeyPair, keyIdOf, type ServiceKeyPair } from './sealed-box.js';
import { logger } from './logger.js';

export type LoadedIdentity = ServiceKeyPair & { keyId: string; generated: boolean };

function keyFilePath(backupsDir: string): string {
  return path.join(backupsDir, '.service-key');
}

type PersistedKey = { publicKey: string; privateKey: string };

/** Carrega o par salvo, ou gera um novo (primeiro boot) e grava no disco com 0600. */
export async function loadOrCreateServiceIdentity(backupsDir: string): Promise<LoadedIdentity> {
  const file = keyFilePath(backupsDir);
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as PersistedKey;
    const publicKey = Buffer.from(parsed.publicKey, 'base64url');
    const privateKey = Buffer.from(parsed.privateKey, 'base64url');
    if (publicKey.length !== 32 || privateKey.length !== 32) throw new Error('tamanho inválido');
    return { publicKey, privateKey, keyId: keyIdOf(publicKey), generated: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.error('service_identity.read_failed', { message: (error as Error).message, file });
      throw new Error(`Não foi possível ler a identidade do serviço em ${file}: ${(error as Error).message}. Corrija o arquivo ou apague-o para gerar uma identidade nova (isso invalida tudo que já foi lacrado).`);
    }
  }

  const pair = generateServiceKeyPair();
  await fs.mkdir(backupsDir, { recursive: true });
  const persisted: PersistedKey = { publicKey: pair.publicKey.toString('base64url'), privateKey: pair.privateKey.toString('base64url') };
  await fs.writeFile(file, JSON.stringify(persisted), { mode: 0o600 });
  await fs.chmod(file, 0o600).catch(() => undefined); // alguns FS não respeitam `mode` no writeFile
  logger.info('service_identity.generated', { keyId: keyIdOf(pair.publicKey), file });
  return { ...pair, keyId: keyIdOf(pair.publicKey), generated: true };
}
