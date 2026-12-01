/**
 * Web: a Clipboard API do navegador, direto (mesmo padrão já usado em `packages/api-client/src/identity/client.ts`).
 * Tipos declarados à mão (mínimos): o app compila sem a `lib` DOM, e puxá-la para um arquivo a puxa para o programa
 * inteiro (mesma lição do `locationPort.web.ts`).
 */
import type { ClipboardPort } from './clipboardPort.types';

interface BrowserNavigator {
  readonly clipboard?: { writeText(text: string): Promise<void> };
}

function browserNavigator(): BrowserNavigator | undefined {
  return (globalThis as { navigator?: BrowserNavigator }).navigator;
}

export const clipboardPort: ClipboardPort = {
  async copyText(text: string): Promise<boolean> {
    try {
      const clipboard = browserNavigator()?.clipboard;
      if (!clipboard) return false;
      await clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  },
};
