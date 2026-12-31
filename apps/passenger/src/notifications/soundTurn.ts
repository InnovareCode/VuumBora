/**
 * No Android, tirar ou trocar um aviso CALA o som dele no meio. Aqui cada aviso espera o som do anterior acabar: com o
 * motorista já perto no aceite, "perto" cortava o "VuumBoraaaa" (dono, 31/12/2026).
 */
export interface SoundTurn {
  /** Resolve `true` na vez deste aviso; `false` se outro mais novo (ou o fim da corrida) tomou o lugar na espera. */
  take(soundMs: number): Promise<boolean>;
  /** Corrida mudou de estado: quem espera desiste, e o próximo não espera ninguém. */
  reset(): void;
}

export function createSoundTurn(
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): SoundTurn {
  let busyUntil = 0;
  let latest = 0;
  return {
    async take(soundMs) {
      latest += 1;
      const mine = latest;
      const left = busyUntil - now();
      if (left > 0) await wait(left);
      if (mine !== latest) return false;
      busyUntil = now() + soundMs;
      return true;
    },
    reset() {
      latest += 1;
      busyUntil = 0;
    },
  };
}
