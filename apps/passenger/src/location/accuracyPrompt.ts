/**
 * Oferece ligar a "Precisão de localização" do Google (rede + GPS) uma vez por abertura do app. Recusar é uma resposta
 * válida: a leitura segue só com o GPS. Antes a janela fazia parte da própria leitura, e recusar (ou demorar a
 * responder) virava "não encontramos sua localização".
 */
export interface AccuracyPromptPort {
  /** `true` quando a localização por rede já está ligada: nada a oferecer. */
  readonly networkEnabled: () => Promise<boolean>;
  /** Mostra a janela do sistema. Rejeita quando a pessoa recusa. */
  readonly prompt: () => Promise<void>;
}

/** Sem resposta à janela neste prazo, a leitura segue mesmo assim. */
export const ACCURACY_PROMPT_TIMEOUT_MS = 60_000;

export function createAccuracyPrompt(port: AccuracyPromptPort, timeoutMs: number = ACCURACY_PROMPT_TIMEOUT_MS): () => Promise<void> {
  let asked = false;
  return async () => {
    if (asked) return;
    asked = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (await port.networkEnabled()) return;
      await Promise.race([port.prompt(), new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))]);
    } catch {
      // Recusou, ou o aparelho não tem essa janela: segue só com o GPS.
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}
