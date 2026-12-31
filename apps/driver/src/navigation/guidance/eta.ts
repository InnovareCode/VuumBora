/**
 * A chegada prevista NUNCA é um instante congelado no momento em que a rota foi calculada — seção 2
 * do plano (`docs/plano-navegacao-no-app.md`): "a hora de chegada é sempre agora + tempo restante,
 * mesmo com o carro parado". `GuidanceState.durationRemainingS` já é proporcional à DISTÂNCIA que
 * falta (não à velocidade atual: ver `guidanceEngine.ts`), então com o carro parado no farol o valor
 * fica constante — é esta função, chamada de novo a cada leitura/render com o `now` de então, que
 * mantém a hora prevista andando junto com o relógio real em vez de ficar presa no passado.
 */
export function etaAtMs(nowMs: number, durationRemainingS: number): number {
  return nowMs + Math.max(0, durationRemainingS) * 1000;
}
