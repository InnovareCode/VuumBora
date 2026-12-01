/**
 * iOS/Android: copia pelo `expo-clipboard` (módulo nativo, ~58.0.4). Sem permissão de sistema a pedir — a cópia nunca
 * fica pendurada em `locating`/`checking` como a localização.
 */
import * as Clipboard from 'expo-clipboard';
import type { ClipboardPort } from './clipboardPort.types';

export const clipboardPort: ClipboardPort = {
  async copyText(text: string): Promise<boolean> {
    try {
      return await Clipboard.setStringAsync(text);
    } catch {
      return false;
    }
  },
};
