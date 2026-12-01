/**
 * Qual função trata cada tipo de trabalho. Nasce vazio: C4 (`trips/**`) e C5
 * (`dispatch/**`) registram aqui os handlers de `dispatch`, `expire_offer` e
 * `search_timeout` quando existirem. Até lá, um trabalho desses tipos só é
 * reentregue e, no fim das tentativas, marcado `failed` (ver `queue.ts`) — hoje
 * nada enfileira esses trabalhos, então isso não tem efeito observável ainda.
 */
import type { JobHandler, JobKind } from './types.js';

export class JobRegistry {
  private readonly handlers = new Map<JobKind, JobHandler>();

  register(kind: JobKind, handler: JobHandler): void {
    if (this.handlers.has(kind)) {
      throw new Error(`já existe handler registrado para o trabalho "${kind}"`);
    }
    this.handlers.set(kind, handler);
  }

  get(kind: JobKind): JobHandler | undefined {
    return this.handlers.get(kind);
  }
}

export function createJobRegistry(): JobRegistry {
  return new JobRegistry();
}
