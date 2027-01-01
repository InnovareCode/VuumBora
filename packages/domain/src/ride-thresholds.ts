/**
 * Prazos e distâncias de produto da corrida, num lugar só (decisão do Atlas em 23/11/2026 para a onda 4,
 * `docs/fichas-de-tela/README.md`, "Prazos de produto"). O dono pode mudar qualquer um aqui sem mexer em tela.
 *
 * Distâncias dependem de GPS de verdade: até o S4, as telas só as usam com posição simulada.
 */

/** P07: depois disto a busca mostra o aviso de busca demorada. */
export const SLOW_DRIVER_SEARCH_SECONDS = 2 * 60;

/** M07: só a esta distância do embarque o motorista pode marcar que chegou (`isAtPickup`). */
export const PICKUP_PROXIMITY_METERS = 100;
/** Folga só do servidor: a última posição que ele tem pode estar alguns segundos atrás da que o app acabou de ler. */
export const PICKUP_SERVER_SLACK_METERS = 50;
/** Teto do desconto pela imprecisão que o próprio GPS informa: leitura muito ruim não pode valer como "chegou". */
export const PICKUP_MAX_ACCURACY_ALLOWANCE_METERS = 50;

/** "Cheguei ao embarque" só vale no local do passageiro (decisão do dono, 01/01/2027; revoga a N19 para a chegada). */
export function isAtPickup(distanceM: number, accuracyM: number | null | undefined, slackM = 0): boolean {
  const allowance = Math.min(Math.max(accuracyM ?? 0, 0), PICKUP_MAX_ACCURACY_ALLOWANCE_METERS);
  return distanceM <= PICKUP_PROXIMITY_METERS + allowance + slackM;
}

/** M09: finalizar a até esta distância do destino não pede confirmação extra. */
export const DESTINATION_PROXIMITY_METERS = 500;

/**
 * M08: espera mínima no local antes do "passageiro não apareceu". Sem taxa de cancelamento no lançamento
 * (decisão 15 do dono, 22/11/2026): a opção não gera cobrança.
 */
export const PASSENGER_NO_SHOW_WAIT_SECONDS = 5 * 60;

/** M5 §9: janela para o passageiro avaliar a corrida (`PassengerRidePort.rate`) depois de `completed`. */
export const RATING_WINDOW_DAYS = 7;
