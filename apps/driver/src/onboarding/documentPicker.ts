/**
 * Porta de escolha do arquivo do documento — versão NATIVA (iOS/Android). O navegador usa `documentPicker.web.ts`
 * (o Metro escolhe pela extensão da plataforma; o TypeScript confere as duas contra os mesmos tipos).
 *
 * Foto (da câmera ou da galeria) é regravada em JPEG com no máximo `MAX_SIDE` no lado maior: endireita o giro da câmera,
 * tira o EXIF (inclusive o GPS) e fica longe do teto de 10 MB. PDF vai como está, com a cópia que o seletor faz no cache.
 */
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File } from 'expo-file-system';
import { DOCUMENT_MAX_SIZE_BYTES, type DocumentContentType } from '@vuumbora/domain/driver';
import type { DocumentPickerSupport, PickResult, PickSource } from './documentPicker.types';

export type { DocumentPickerSupport, PickedDocument, PickFailure, PickResult, PickSource } from './documentPicker.types';
export { PICK_FAILURE_MESSAGE } from './documentPicker.types';

/** Lado maior da foto enviada: a letra miúda da CNH continua legível na conferência. */
const MAX_SIDE = 2400;
const JPEG_QUALITY = 0.85;
const PDF = 'application/pdf';

export const documentPickerSupport: DocumentPickerSupport = { camera: true, file: true };

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function toJpeg(uri: string): Promise<string> {
  // Regrava antes de medir: a câmera pode entregar a foto deitada com um aviso de giro, e largura/altura dela não servem.
  const upright = await manipulateAsync(uri, [], { compress: 1, format: SaveFormat.JPEG });
  const landscape = upright.width >= upright.height;
  const resize = Math.max(upright.width, upright.height) > MAX_SIDE ? [{ resize: landscape ? { width: MAX_SIDE } : { height: MAX_SIDE } }] : [];
  const final = await manipulateAsync(upright.uri, resize, { compress: JPEG_QUALITY, format: SaveFormat.JPEG });
  if (final.uri !== upright.uri) releasePickedDocument(upright.uri);
  return final.uri;
}

async function prepare(uri: string, name: string, contentType: DocumentContentType): Promise<PickResult> {
  try {
    const bytes = await new File(uri).bytes();
    if (bytes.byteLength === 0) return { ok: false, reason: 'empty' };
    if (bytes.byteLength > DOCUMENT_MAX_SIZE_BYTES) return { ok: false, reason: 'too_large' };
    const sha256 = toHex(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes))));
    return { ok: true, file: { uri, name, contentType, sizeBytes: bytes.byteLength, sha256 } };
  } catch {
    return { ok: false, reason: 'read_failed' };
  }
}

async function preparePhoto(source: string, name: string): Promise<PickResult> {
  try {
    return await prepare(await toJpeg(source), name, 'image/jpeg');
  } catch {
    return { ok: false, reason: 'read_failed' };
  } finally {
    releasePickedDocument(source);
  }
}

async function takePhoto(): Promise<PickResult> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { ok: false, reason: 'permission_denied' };
  const shot = await ImagePicker.launchCameraAsync({ cameraType: ImagePicker.CameraType.back, mediaTypes: ['images'], allowsEditing: false, quality: 1 });
  if (shot.canceled) return { ok: false, reason: 'cancelled' };
  const photo = shot.assets[0];
  return photo ? preparePhoto(photo.uri, 'Foto do documento.jpg') : { ok: false, reason: 'read_failed' };
}

async function chooseFile(): Promise<PickResult> {
  const picked = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', PDF], copyToCacheDirectory: true });
  if (picked.canceled) return { ok: false, reason: 'cancelled' };
  const asset = picked.assets[0];
  if (!asset) return { ok: false, reason: 'read_failed' };
  // Alguns gerenciadores de arquivo ignoram o filtro ou não dizem o tipo: aí a extensão decide, só entre os aceitos.
  const type = asset.mimeType && asset.mimeType !== 'application/octet-stream' ? asset.mimeType : asset.name;
  if (/(^application\/|\.)pdf$/i.test(type)) return prepare(asset.uri, asset.name, PDF);
  if (/(^image\/|\.)(jpe?g|png)$/i.test(type)) return preparePhoto(asset.uri, asset.name);
  releasePickedDocument(asset.uri);
  return { ok: false, reason: 'unsupported_type' };
}

export async function pickDocument(source: PickSource): Promise<PickResult> {
  try {
    return await (source === 'camera' ? takePhoto() : chooseFile());
  } catch {
    return { ok: false, reason: source === 'camera' ? 'unavailable' : 'read_failed' };
  }
}

/** Apaga a cópia do cache: documento pessoal não fica no aparelho depois do envio. */
export function releasePickedDocument(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Arquivo de cache: falha ao apagar não é erro para a tela.
  }
}
