/**
 * Teto de quadros por segundo, por conexão (§4.2: "4429 quadros demais, > 10/s"). Janela FIXA (não
 * deslizante) de propósito: a imprecisão de borda (até 2x no limite entre duas janelas) é aceitável
 * para uma defesa contra martelo, e uma janela fixa é O(1) sem guardar carimbos de tempo por quadro.
 */
export class FrameRateLimiter {
  private windowStartMs: number;
  private countInWindow = 0;

  constructor(private readonly maxPerSecond: number, private readonly now: () => number = Date.now) {
    this.windowStartMs = this.now();
  }

  /** `true` = quadro aceito; `false` = estourou o teto (quem chama fecha a conexão com `4429`). */
  allow(): boolean {
    const t = this.now();
    if (t - this.windowStartMs >= 1_000) {
      this.windowStartMs = t;
      this.countInWindow = 0;
    }
    this.countInWindow += 1;
    return this.countInWindow <= this.maxPerSecond;
  }
}
