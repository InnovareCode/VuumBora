/**
 * Contadores do arnês — nada aqui decide "0 em A1-A4" (isso é `audit.ts`, consulta ao banco); isto é só o
 * placar observável do lado do ROBÔ, para o relatório mostrar o que foi de fato exercitado.
 */
export interface Stats {
  requested: number;
  requestFailed: Record<string, number>;
  accepted: number;
  declined: number;
  completed: number;
  tripFailed: number;
  tripCancelledByPassenger: number;
  tripCancelledByPassengerRefused: number;
  doubleAcceptRaces: number;
  doubleAcceptViolations: number;
  /** Nenhum dos dois venceu (3º ator — cancelamento/expiração — resolveu no meio): legítimo, não é violação. */
  doubleAcceptBothLost: number;
  lateAcceptAttempts: number;
  lateAcceptWronglyOk: number;
  foreignOfferAttempts: number;
  foreignOfferWronglyOk: number;
  stuckTrips: number;
}

export function newStats(): Stats {
  return {
    requested: 0,
    requestFailed: {},
    accepted: 0,
    declined: 0,
    completed: 0,
    tripFailed: 0,
    tripCancelledByPassenger: 0,
    tripCancelledByPassengerRefused: 0,
    doubleAcceptRaces: 0,
    doubleAcceptViolations: 0,
    doubleAcceptBothLost: 0,
    lateAcceptAttempts: 0,
    lateAcceptWronglyOk: 0,
    foreignOfferAttempts: 0,
    foreignOfferWronglyOk: 0,
    stuckTrips: 0,
  };
}

export function bump(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
