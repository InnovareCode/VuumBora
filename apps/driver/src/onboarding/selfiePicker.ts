/**
 * Porta de captura de selfie — versão NATIVA (iOS/Android). O navegador usa `selfiePicker.web.ts` (o Metro escolhe
 * pela extensão da plataforma; o TypeScript confere as duas contra os mesmos tipos, `selfiePicker.types.ts`).
 *
 * Câmera FRONTAL, sem galeria (`expo-image-picker`, `launchCameraAsync`), recorte quadrado + redimensão para 720×720
 * e compressão JPEG abaixo de `MAX_SIZE_BYTES` (`expo-image-manipulator`) — sem dado de localização no arquivo (o
 * recorte/recompressão já descarta os metadados EXIF originais, inclusive GPS). SHA-256 por `expo-crypto` sobre os
 * bytes finais (`expo-file-system`, API nova `File`).
 */
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File } from 'expo-file-system';
import type { SelfiePickerSupport, SelfiePickResult } from './selfiePicker.types';

export type { SelfiePhoto, SelfiePickerSupport, SelfiePickFailure, SelfiePickResult } from './selfiePicker.types';
export { SELFIE_PICK_FAILURE_MESSAGE } from './selfiePicker.types';

/** Lado do quadrado final. */
const TARGET_SIDE = 720;
/** Teto do arquivo comprimido. */
const MAX_SIZE_BYTES = 400 * 1024;
/** Tentativas de recompressão, da melhor qualidade para a pior, até caber no teto. */
const COMPRESS_QUALITIES = [0.8, 0.6, 0.4, 0.25] as const;

export const selfiePickerSupport: SelfiePickerSupport = { camera: true };

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Recorta para o maior quadrado centralizado e redimensiona para `TARGET_SIDE`, depois recomprime até caber no teto. */
async function squareJpegUnderLimit(sourceUri: string, width: number, height: number): Promise<{ readonly uri: string; readonly sizeBytes: number }> {
  const side = Math.min(width, height);
  const originX = Math.max(0, Math.round((width - side) / 2));
  const originY = Math.max(0, Math.round((height - side) / 2));

  let croppedUri: string | undefined;
  let last: { readonly uri: string; readonly sizeBytes: number } | undefined;
  for (const quality of COMPRESS_QUALITIES) {
    const result = await manipulateAsync(
      croppedUri ?? sourceUri,
      croppedUri ? [] : [{ crop: { originX, originY, width: side, height: side } }, { resize: { width: TARGET_SIDE, height: TARGET_SIDE } }],
      { compress: quality, format: SaveFormat.JPEG },
    );
    croppedUri = result.uri;
    last = { uri: result.uri, sizeBytes: new File(result.uri).size };
    if (last.sizeBytes <= MAX_SIZE_BYTES) return last;
  }
  // `COMPRESS_QUALITIES` nunca é vazio (constante deste arquivo): o laço sempre passa por aqui ao menos uma vez.
  return last as { readonly uri: string; readonly sizeBytes: number };
}

/** Câmera frontal, sem edição do usuário (o recorte quadrado é automático, não um passo a mais para a pessoa). */
export async function captureSelfie(): Promise<SelfiePickResult> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { ok: false, reason: 'permission_denied' };

  let asset: ImagePicker.ImagePickerAsset;
  try {
    const picked = await ImagePicker.launchCameraAsync({
      cameraType: ImagePicker.CameraType.front,
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 1,
    });
    if (picked.canceled) return { ok: false, reason: 'cancelled' };
    const first = picked.assets[0];
    if (!first) return { ok: false, reason: 'read_failed' };
    asset = first;
  } catch {
    return { ok: false, reason: 'unavailable' };
  }

  try {
    // Regrava antes de medir: a câmera pode entregar a foto deitada com um aviso de giro, e largura/altura dela não servem.
    const upright = await manipulateAsync(asset.uri, [], { compress: 1, format: SaveFormat.JPEG });
    const { uri, sizeBytes } = await squareJpegUnderLimit(upright.uri, upright.width, upright.height);
    const bytes = await new File(uri).bytes();
    const sha256 = toHex(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes)));
    return { ok: true, photo: { uri, contentType: 'image/jpeg', sizeBytes, sha256 } };
  } catch {
    return { ok: false, reason: 'read_failed' };
  }
}

/** Solta o arquivo (a tela chama ao trocar de foto ou ao terminar o envio). No aparelho, o cache some sozinho; aqui só por limpeza. */
export function releaseSelfie(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Arquivo de cache: falha ao apagar não é erro para a tela.
  }
}
