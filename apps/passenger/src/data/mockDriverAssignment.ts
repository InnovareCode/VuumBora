import type { TripDriverSummary } from '@vuumbora/api-client/passenger';

/**
 * Motorista atribuído de DEMONSTRAÇÃO (P08/P09) — sem `DriverMatchingPort` real
 * implementado ainda (pendência da Vega: o backend que de fato encontra e atribui um
 * motorista). Formato é PROVISÓRIO, não é contrato de backend: nome, nota, veículo e
 * placa aqui só preenchem a tela com algo plausível, sinalizado por `MockBadge` nas telas
 * que o consomem.
 */
export interface AssignedDriverInfo {
  /**
   * Id estável só para marcar ESTE motorista no mock da porta de corrida (`control.advance`/
   * `control.setDriverSummary`, `@vuumbora/api-client/passenger`) — nenhuma tela exibe isto.
   */
  readonly driverId: string;
  readonly name: string;
  /** Ausente quando o servidor não informa: a tela esconde a nota, nunca inventa uma. */
  readonly rating?: number;
  readonly vehicleModel: string;
  readonly vehicleColor: string;
  readonly plate: string;
  readonly photoUri?: string;
}

export const MOCK_ASSIGNED_DRIVER: AssignedDriverInfo & { readonly rating: number } = {
  driverId: 'mock-driver-roberto-silva',
  name: 'Roberto Silva',
  rating: 4.8,
  vehicleModel: 'Chevrolet Onix',
  vehicleColor: 'Branco',
  plate: 'NTL4F27',
};

/**
 * Reconstrói o motorista exibível a partir do `TripDriverSummary` do CONTRATO (M5 §9) — usado ao
 * reabrir a corrida pela `current()` (C9), quando a tela não tem o objeto de demonstração completo
 * à mão, só o que o snapshot do servidor trouxe. O contrato só promete `driverId`/`firstName`/
 * `plate`; `vehicleModel`/`vehicleColor`/`rating` são OPCIONAIS nele (ainda não preenchidos pelo
 * mock em todo `setDriverSummary`, ver `rideSimulator.ts`). Mesmo `driverId` do motorista de
 * demonstração → devolve o objeto completo (nome inteiro, nota, veículo) em vez de truncar para o
 * primeiro nome só porque o snapshot não carrega sobrenome.
 */
export function toAssignedDriverInfo(summary: TripDriverSummary): AssignedDriverInfo {
  if (summary.driverId === MOCK_ASSIGNED_DRIVER.driverId) return MOCK_ASSIGNED_DRIVER;
  return {
    driverId: summary.driverId,
    name: summary.firstName,
    ...(summary.rating !== undefined ? { rating: summary.rating } : {}),
    vehicleModel: summary.vehicleModel ?? 'Veículo não informado',
    vehicleColor: summary.vehicleColor ?? '—',
    plate: summary.plate,
    // docs/contrato-foto-motorista.md §Passageiro: mesma foto aprovada do cadastro, via URL que o
    // servidor já assina — nunca fabricada aqui. Sem ela (motorista sem foto aprovada, não devia
    // acontecer), a tela cai nas iniciais do `Avatar`.
    ...(summary.photoUrl ? { photoUri: summary.photoUrl } : {}),
  };
}
