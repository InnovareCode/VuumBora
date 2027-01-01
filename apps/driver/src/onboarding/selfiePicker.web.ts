/**
 * Porta de captura de selfie — versão WEB (a que roda no `expo start --web`, no export de revisão e no navegador do
 * celular). Sem API de câmera nativa no navegador: abre o seletor do próprio navegador com um `<input type="file"
 * capture="user">` criado na hora (no celular abre a câmera FRONTAL; no computador cai no seletor de arquivo, mesma
 * limitação de `documentPicker.web.ts`). O recorte quadrado e a compressão usam `<canvas>` (sem dependência nativa).
 *
 * Tipos do navegador declarados à mão (mínimos): o app compila sem a `lib` DOM (mesma lição de
 * `documentPicker.web.ts`/`packages/ui/src/browserOnline.ts`).
 */
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import type { SelfiePickerSupport, SelfiePickFailure, SelfiePickResult } from './selfiePicker.types';

export type { SelfiePhoto, SelfiePickerSupport, SelfiePickFailure, SelfiePickResult } from './selfiePicker.types';
export { SELFIE_PICK_FAILURE_MESSAGE } from './selfiePicker.types';

const TARGET_SIDE = 720;
const MAX_SIZE_BYTES = 400 * 1024;
const COMPRESS_QUALITIES = [0.8, 0.6, 0.4, 0.25] as const;

interface BrowserBlob {
  readonly type: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface BrowserFile extends BrowserBlob {
  readonly name: string;
}

interface BrowserFileInput {
  type: string;
  accept: string;
  value: string;
  readonly files: { readonly length: number; item(index: number): BrowserFile | null } | null;
  readonly style: { display: string };
  setAttribute(name: string, value: string): void;
  addEventListener(type: 'change' | 'cancel', listener: () => void): void;
  click(): void;
  remove(): void;
}

interface BrowserImageElement {
  width: number;
  height: number;
  src: string;
  onload: (() => void) | null;
  onerror: (() => void) | null;
}

interface BrowserCanvasContext2D {
  drawImage(image: BrowserImageElement, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
}

interface BrowserCanvas {
  width: number;
  height: number;
  getContext(kind: '2d'): BrowserCanvasContext2D | null;
  toBlob(callback: (blob: BrowserBlob | null) => void, type: string, quality: number): void;
}

interface BrowserGlobals {
  readonly document?: {
    createElement(tag: 'input'): BrowserFileInput;
    createElement(tag: 'canvas'): BrowserCanvas;
    readonly body: { appendChild(node: BrowserFileInput): void };
  };
  readonly Image?: new () => BrowserImageElement;
  readonly URL?: { createObjectURL(file: BrowserBlob): string; revokeObjectURL(url: string): void };
  readonly addEventListener?: (type: 'focus', listener: () => void) => void;
  readonly removeEventListener?: (type: 'focus', listener: () => void) => void;
}

const browser = globalThis as unknown as BrowserGlobals;

export const selfiePickerSupport: SelfiePickerSupport = { camera: browser.document !== undefined };

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Quanto esperar, depois de a janela voltar ao foco, por um `change` atrasado antes de dar o seletor por fechado. */
const CANCEL_GRACE_MS = 800;

function pickFromCamera(): Promise<BrowserFile | null> {
  const doc = browser.document;
  if (!doc) return Promise.resolve(null);
  return new Promise((resolve) => {
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', 'user');
    input.style.display = 'none';
    let settled = false;
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (file: BrowserFile | null) => {
      if (settled) return;
      settled = true;
      if (cancelTimer !== undefined) clearTimeout(cancelTimer);
      browser.removeEventListener?.('focus', onWindowFocus);
      input.remove();
      resolve(file);
    };
    const onWindowFocus = () => {
      cancelTimer = setTimeout(() => finish(null), CANCEL_GRACE_MS);
    };
    input.addEventListener('change', () => {
      finish(input.files && input.files.length > 0 ? input.files.item(0) : null);
    });
    input.addEventListener('cancel', () => finish(null));
    browser.addEventListener?.('focus', onWindowFocus);
    doc.body.appendChild(input);
    input.click();
  });
}

function loadImage(blob: BrowserBlob): Promise<BrowserImageElement> {
  return new Promise((resolve, reject) => {
    const ImageCtor = browser.Image;
    if (!ImageCtor || !browser.URL) return reject(new Error('sem suporte de imagem'));
    const img = new ImageCtor();
    const uri = browser.URL.createObjectURL(blob);
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('falha ao carregar a imagem'));
    img.src = uri;
  });
}

function canvasToBlob(canvas: BrowserCanvas, quality: number): Promise<BrowserBlob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality));
}

async function squareJpegUnderLimit(source: BrowserFile): Promise<BrowserBlob> {
  const doc = browser.document;
  if (!doc) throw new Error('sem suporte de canvas');
  const img = await loadImage(source);
  const side = Math.min(img.width, img.height);
  const originX = Math.max(0, Math.round((img.width - side) / 2));
  const originY = Math.max(0, Math.round((img.height - side) / 2));

  const canvas = doc.createElement('canvas');
  canvas.width = TARGET_SIDE;
  canvas.height = TARGET_SIDE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('sem contexto 2d');
  ctx.drawImage(img, originX, originY, side, side, 0, 0, TARGET_SIDE, TARGET_SIDE);

  let blob: BrowserBlob | null = null;
  for (const quality of COMPRESS_QUALITIES) {
    blob = await canvasToBlob(canvas, quality);
    if (blob && blob.size <= MAX_SIZE_BYTES) return blob;
  }
  if (!blob) throw new Error('falha ao comprimir');
  return blob;
}

export async function captureSelfie(): Promise<SelfiePickResult> {
  if (!browser.document) return { ok: false, reason: 'unavailable' as SelfiePickFailure };
  const picked = await pickFromCamera();
  if (!picked) return { ok: false, reason: 'cancelled' };
  try {
    const blob = await squareJpegUnderLimit(picked);
    const sha256 = toHex(await digest(CryptoDigestAlgorithm.SHA256, new Uint8Array(await blob.arrayBuffer())));
    const uri = browser.URL?.createObjectURL(blob);
    if (!uri) return { ok: false, reason: 'read_failed' };
    return { ok: true, photo: { uri, contentType: 'image/jpeg', sizeBytes: blob.size, sha256 } };
  } catch {
    return { ok: false, reason: 'read_failed' };
  }
}

/** Solta a URL `blob:` da foto (ao trocar ou terminar o envio). */
export function releaseSelfie(uri: string): void {
  if (uri.startsWith('blob:')) browser.URL?.revokeObjectURL(uri);
}
