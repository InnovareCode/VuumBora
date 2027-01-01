/**
 * Porta de CAPTURA DE SELFIE — câmera frontal, sem galeria, sempre JPEG quadrado comprimido. Usada pelas duas telas
 * que fotografam o próprio motorista (contrato da foto do motorista, 01/01/2027): "Sua foto" (`profile_photo`, envio
 * comum de documento) e "Confirme que é você" (selfie de conferência, `DriverIdentityCheckPort`). Mesma forma de
 * `documentPicker.types.ts` (arquivo irmão, para câmera traseira/arquivo de documento comum), nunca importado por ele
 * nem o contrário — são portas independentes, cada uma com a versão nativa e a versão web.
 */

/** O arquivo pronto para pedir a URL de envio: já recortado, redimensionado e comprimido. */
export interface SelfiePhoto {
  /** `file://`/`content://` no aparelho; `blob:` no navegador. */
  readonly uri: string;
  readonly contentType: 'image/jpeg';
  readonly sizeBytes: number;
  /** SHA-256 em hexadecimal minúsculo (o servidor confere no `submit`). */
  readonly sha256: string;
}

/**
 * - `cancelled`: a pessoa fechou a câmera sem tirar a foto (não é erro: a tela não diz nada).
 * - `permission_denied`: câmera negada (a tela oferece abrir os Ajustes).
 * - `unavailable`: este aparelho/versão ainda não tem como tirar a foto.
 * - `read_failed`: a foto veio, mas não deu para preparar o arquivo (recorte, compressão ou hash).
 */
export type SelfiePickFailure = 'cancelled' | 'permission_denied' | 'unavailable' | 'read_failed';

export type SelfiePickResult = { readonly ok: true; readonly photo: SelfiePhoto } | { readonly ok: false; readonly reason: SelfiePickFailure };

export interface SelfiePickerSupport {
  readonly camera: boolean;
}

/** Texto de cada falha (a tela mostra no próprio cartão da foto). `cancelled` não tem texto. */
export const SELFIE_PICK_FAILURE_MESSAGE: Record<Exclude<SelfiePickFailure, 'cancelled'>, string> = {
  permission_denied: 'Para tirar a foto, permita o uso da câmera nas configurações do aparelho.',
  unavailable: 'Tirar foto por este aparelho ainda não está disponível nesta versão do aplicativo.',
  read_failed: 'Não conseguimos preparar esta foto. Tire de novo.',
};
