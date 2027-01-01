/**
 * Quem está conectado agora, por conta — só o que o protocolo exige saber por fora de cada conexão:
 *
 *  - "substituído por conexão mais nova da MESMA conta" (§4.2, `4409`): ao autenticar, fecha qualquer
 *    conexão anterior da mesma conta ANTES de registrar a nova.
 *  - revogação (`NOTIFY account_revoked`): fecha toda conexão da conta na hora (§4.2), de fora do
 *    quadro que a causou (pode vir de outra aba, outro aparelho, o painel admin).
 *
 * Genérico no tipo da conexão (`T`, só precisa de `close()`) de propósito: `route.ts` passa a
 * `Connection` real; os testes deste arquivo passam um objeto qualquer — nunca um socket de verdade.
 */
import type { Closable } from './connection.js';

export class ConnectionRegistry<T extends Closable> {
  private readonly byAccount = new Map<string, Set<T>>();

  /** Fecha qualquer conexão anterior da conta (código `code`) e registra esta como a vigente. */
  replace(accountId: string, conn: T, code: number, reason: string): void {
    const previous = this.byAccount.get(accountId);
    if (previous) {
      for (const old of previous) old.close(code, reason);
      previous.clear();
    } else {
      this.byAccount.set(accountId, new Set());
    }
    this.byAccount.get(accountId)!.add(conn);
  }

  /** Tira a conexão do registro (chamado no `close` do socket, autenticado ou não). Idempotente. */
  remove(accountId: string, conn: T): void {
    this.byAccount.get(accountId)?.delete(conn);
  }

  /** Fecha toda conexão viva da conta (revogação) e esvazia o registro dela. */
  closeAccount(accountId: string, code: number, reason: string): void {
    const set = this.byAccount.get(accountId);
    if (!set) return;
    for (const conn of set) conn.close(code, reason);
    set.clear();
  }

  /** As conexões vivas de uma conta. */
  of(accountId: string): Iterable<T> {
    return this.byAccount.get(accountId) ?? [];
  }

  /** Todas as conexões vivas, de toda conta — para `resync` em massa e para o desligamento do servidor. */
  *all(): IterableIterator<T> {
    for (const set of this.byAccount.values()) yield* set;
  }
}
