/**
 * Decide se um aviso que está chegando deve aparecer (banner/som) — regra pura (M5, fatia C13).
 *
 * LOCAL (`corrida-aceita`/`motorista-chegou`/`corrida`, agendados por `rideNotifier.ts` a partir da store
 * da corrida) sempre aparece: é o próprio app quem decidiu mostrar, e só existe enquanto o processo está vivo.
 *
 * REMOTO (push do FCM) com o app em PRIMEIRO PLANO repete o MESMO evento que a store já está tratando ao
 * vivo — sem esta regra, a pessoa veria/ouviria o aviso em dobro (uma vez pelo local, outra pelo remoto,
 * que o Android também entrega à bandeja mesmo com o app aberto). Em SEGUNDO PLANO é o único aviso que
 * existe (o processo pode já ter morrido — por isso o C13 existe) e por isso sempre aparece, sem esta checagem.
 */
export interface ForegroundPushDecision {
  /** `request.trigger?.type === 'push'` (expo-notifications): só o remoto tem este tipo de gatilho. */
  readonly isRemotePush: boolean;
  /** `AppState.currentState === 'active'`. */
  readonly appIsActive: boolean;
}

export function shouldSuppressForegroundPush({ isRemotePush, appIsActive }: ForegroundPushDecision): boolean {
  return isRemotePush && appIsActive;
}

/**
 * `notification.request.trigger` é `NotificationTrigger` (expo-notifications), um tipo largo o bastante para
 * incluir `ChannelAwareTriggerInput` (`{ channelId }`, sem `type`) e `null` — por isso o `in` antes do acesso,
 * em vez de `trigger?.type`, que o TypeScript recusa (a propriedade não existe em todo membro da união).
 */
export function isRemotePushTrigger(trigger: unknown): boolean {
  return trigger !== null && typeof trigger === 'object' && 'type' in trigger && trigger.type === 'push';
}
