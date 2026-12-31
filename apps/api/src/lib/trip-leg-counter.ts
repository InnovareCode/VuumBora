/**
 * Contador por (corrida, trecho), em memória — F1 (navegação do motorista, `docs/plano-navegacao-no-app.md`
 * §2): "por corrida e trecho, no máximo 15 `reroute`". Sem janela de tempo (não é um RATE limit comum): o
 * teto vale para a DURAÇÃO do trecho, e o trecho muda sozinho quando a corrida avança de fase (a CHAVE
 * troca — `tripId|leg` — então o contador do trecho novo nasce zerado, sem precisar "resetar" nada).
 *
 * Memória limitada (mesmo espírito de `AccountRateLimiter`): acima de `maxKeys` chaves, a mais antiga sai.
 * Um processo, uma memória.
 */
export class TripLegCounter {
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly max: number,
    private readonly maxKeys: number = 20_000,
  ) {}

  /** `false` = já bateu no teto (não deve consumir). */
  check(key: string): boolean {
    return (this.counts.get(key) ?? 0) < this.max;
  }

  /** Consome UMA unidade da chave. Quem chama já conferiu `check` antes (recusado não consome). */
  take(key: string): void {
    const next = (this.counts.get(key) ?? 0) + 1;
    this.counts.delete(key); // reinsere no fim (ordem de inserção do `Map`) — a mais antiga é a próxima a sair.
    this.counts.set(key, next);
    while (this.counts.size > this.maxKeys) {
      const oldest = this.counts.keys().next();
      if (oldest.done) break;
      this.counts.delete(oldest.value);
    }
  }
}
