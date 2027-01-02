#!/usr/bin/env node
/**
 * Abre um `.vbk` (cópia de backup do VuumBora) SEM depender do workspace `apps/backup` — só
 * Node puro, pensado para rodar numa máquina de recuperação que só tem o repositório (ou nem
 * isso: copie este arquivo sozinho, ele não importa nada do resto do repo).
 *
 * Reimplementa o MESMO formato de `apps/backup/src/backup-crypto.ts` (cifra) e
 * `apps/backup/src/tar.ts` (empacotamento) — ver o comentário grande no topo daquele arquivo.
 * Mudar o formato lá sem mudar aqui quebra a abertura manual: o teste
 * `apps/backup/test/backup-crypto.test.ts` confere os dois contra o mesmo arquivo.
 *
 * Uso:
 *   node abrir-copia.mjs <arquivo.vbk> <chave-base64url> <pasta-de-destino>
 *
 * A chave é a mesma que está (lacrada) em `backup_settings.backup_key_sealed` — peça para quem
 * tem acesso ao painel/banco abrir e copiar em base64url (docs/backup-e-restauracao.md, seção de
 * restauração, explica de onde tirar).
 *
 * Resultado em <pasta-de-destino>:
 *   manifesto.json   metadados da cópia (quando foi feita, quantas tabelas, etc.)
 *   banco.dump       dump do Postgres (formato --custom); restaure com:
 *                      pg_restore --no-owner --clean --if-exists -d "$DATABASE_URL" banco.dump
 *   documentos/      documentos dos motoristas, se a cópia incluiu (árvore idêntica ao original)
 *   chaves.json      chaves do servidor que a cópia guardou (ex.: a chave de 2FA/SMTP) — depois
 *                    de restaurar o banco, é isso que devolve o admin a conseguir logar nele
 */
import { createDecipheriv, createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const MAGIC = Buffer.from('VBBKP', 'latin1');
const VERSION = 1;
const FINGERPRINT_BYTES = 4;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AAD_BYTES = MAGIC.length + 1 + FINGERPRINT_BYTES;
const HEADER_BYTES = AAD_BYTES + IV_BYTES;
const KEY_BYTES = 32;
const BLOCK = 512;

class AbrirCopiaError extends Error {}

function fail(message) {
  console.error(`[abrir-copia] ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const [file, keyB64, destDir] = argv;
  if (!file || !keyB64 || !destDir) {
    fail('uso: node abrir-copia.mjs <arquivo.vbk> <chave-base64url> <pasta-de-destino>');
  }
  const key = Buffer.from(keyB64, 'base64url');
  if (key.length !== KEY_BYTES) fail(`a chave precisa ter ${KEY_BYTES} bytes depois de decodificada em base64url (tem ${key.length}). Confira se copiou a chave inteira.`);
  return { file, key, destDir };
}

/** Lê o arquivo inteiro para memória e decifra (arquivos de backup ficam na casa de dezenas/centenas de MB — aceitável para uma ferramenta de recuperação manual). */
async function readAndDecrypt(file, key) {
  const raw = await fs.readFile(file).catch((error) => {
    if (error.code === 'ENOENT') fail(`arquivo não encontrado: ${file}`);
    throw error;
  });
  if (raw.length < HEADER_BYTES + TAG_BYTES) throw new AbrirCopiaError('O arquivo está cortado: menor que o cabeçalho + a prova de integridade.');

  const head = raw.subarray(0, HEADER_BYTES);
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new AbrirCopiaError('Este arquivo não é uma cópia cifrada do VuumBora (a marca do formato não bate).');
  }
  const version = head[MAGIC.length];
  if (version !== VERSION) throw new AbrirCopiaError(`Esta cópia usa a versão ${version} do formato, e este script só abre a ${VERSION}.`);

  const fileFingerprint = head.subarray(MAGIC.length + 1, AAD_BYTES).toString('hex');
  const expectedFingerprint = createHash('sha256').update(key).digest('hex').slice(0, FINGERPRINT_BYTES * 2);
  if (fileFingerprint !== expectedFingerprint) {
    throw new AbrirCopiaError(`Chave errada: esta cópia foi cifrada com a chave de impressão digital ${fileFingerprint}, e a chave informada é a ${expectedFingerprint}.`);
  }

  const iv = head.subarray(AAD_BYTES, HEADER_BYTES);
  const tag = raw.subarray(raw.length - TAG_BYTES);
  const ciphertext = raw.subarray(HEADER_BYTES, raw.length - TAG_BYTES);

  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(head.subarray(0, AAD_BYTES));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new AbrirCopiaError('Falha na verificação: o arquivo foi alterado, está corrompido ou está incompleto. Não use esta cópia.');
  }
}

function readOctal(field) {
  const text = field.toString('ascii').replace(/\0.*$/, '').trim();
  return text === '' ? 0 : parseInt(text, 8);
}

function readAscii(field) {
  const idx = field.indexOf(0);
  return (idx === -1 ? field : field.subarray(0, idx)).toString('utf8');
}

/** Extrai um `.tar` USTAR (já decifrado, em memória) para `destDir`. Recusa qualquer entrada que tente sair da pasta de destino. */
async function extractTar(buf, destDir) {
  const entries = [];
  let offset = 0;
  while (offset + BLOCK <= buf.length) {
    const header = buf.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break; // bloco(s) zerado(s) de encerramento
    const prefix = readAscii(header.subarray(345, 500));
    const name = readAscii(header.subarray(0, 100));
    const size = readOctal(header.subarray(124, 136));
    const typeflag = String.fromCharCode(header[156] ?? 0);
    const fullName = prefix ? `${prefix}/${name}` : name;
    offset += BLOCK;

    const relative = fullName.replace(/\/+$/, '');
    const resolved = path.resolve(destDir, relative);
    if (!resolved.startsWith(path.resolve(destDir) + path.sep) && resolved !== path.resolve(destDir)) {
      throw new AbrirCopiaError(`entrada do pacote tenta escrever fora da pasta de destino: "${fullName}"`);
    }

    if (typeflag === '5') {
      await fs.mkdir(resolved, { recursive: true });
      entries.push({ name: relative, type: 'directory' });
      continue;
    }

    await fs.mkdir(path.dirname(resolved), { recursive: true });
    await fs.writeFile(resolved, buf.subarray(offset, offset + size));
    entries.push({ name: relative, type: 'file', size });

    offset += size;
    const pad = size % BLOCK === 0 ? 0 : BLOCK - (size % BLOCK);
    offset += pad;
  }
  return entries;
}

async function main() {
  const { file, key, destDir } = parseArgs(process.argv.slice(2));
  console.log(`[abrir-copia] lendo ${file}...`);
  let plaintext;
  try {
    plaintext = await readAndDecrypt(file, key);
  } catch (error) {
    if (error instanceof AbrirCopiaError) fail(error.message);
    throw error;
  }
  console.log(`[abrir-copia] chave confere. Extraindo para ${destDir}...`);
  await fs.mkdir(destDir, { recursive: true });
  const entries = await extractTar(plaintext, destDir);

  const manifestEntry = entries.find((e) => e.name === 'manifesto.json');
  if (manifestEntry) {
    const manifest = JSON.parse(await fs.readFile(path.join(destDir, 'manifesto.json'), 'utf8'));
    console.log('[abrir-copia] manifesto:', JSON.stringify(manifest, null, 2));
  }
  const dumpOk = entries.some((e) => e.name === 'banco.dump');
  const docsCount = entries.filter((e) => e.type === 'file' && e.name.startsWith('documentos/')).length;
  const keysOk = entries.some((e) => e.name === 'chaves.json');

  console.log(`[abrir-copia] ok: banco.dump=${dumpOk ? 'sim' : 'NÃO (!)'}, documentos=${docsCount}, chaves.json=${keysOk ? 'sim' : 'não (formato antigo ou cópia sem chaves)'}`);
  if (dumpOk) {
    console.log('[abrir-copia] para restaurar o banco: pg_restore --no-owner --clean --if-exists -d "$DATABASE_URL" ' + path.join(destDir, 'banco.dump'));
  }
}

main().catch((error) => {
  console.error('[abrir-copia] erro inesperado:', error.message);
  process.exit(1);
});
