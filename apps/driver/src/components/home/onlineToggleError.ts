/**
 * M05/F06 (`docs/plano-m5.md` §5) — texto do aviso quando `setDriverAvailability` falha: permissão de
 * localização negada, GPS desligado, sem sinal, ou a recusa do próprio servidor (cadastro não aprovado,
 * documento vencido, oferta pendente). Antes disso a tela só dava `console.warn` — achado real (a pessoa
 * tocava "Ficar online" e nada parecia acontecer). `openSettings` só quando o motivo SÓ se resolve nas
 * configurações do aparelho; o resto tem "Tentar de novo" como a própria ação.
 */
import type { ApiError } from '@vuumbora/api-client';
import type { DriverAvailabilitySnapshot } from '@vuumbora/api-client/driver';
import { formatClockTime } from '../../utils/offerFormat';

export interface OnlineToggleErrorInfo {
  readonly message: string;
  readonly openSettings: boolean;
}

/** O servidor desligou o motorista sem ele pedir: diz o porquê e o que fazer. */
export function forcedOfflineMessage({ reason, pausedUntil }: Pick<DriverAvailabilitySnapshot, 'reason' | 'pausedUntil'>): string {
  switch (reason) {
    case 'cancel_limit':
      return pausedUntil
        ? `Você cancelou várias corridas hoje e está em pausa. Volte a ficar online às ${formatClockTime(new Date(pausedUntil))}.`
        : 'Você cancelou várias corridas hoje e está em pausa. Tente ficar online mais tarde.';
    case 'missed_offers':
      return 'Você ficou offline porque não respondeu às últimas corridas. Fique online para voltar a receber.';
    case 'document_expired':
      return 'Você ficou offline porque um documento do seu cadastro venceu. Envie a versão atualizada para voltar.';
    case 'suspended':
      return 'Você ficou offline porque sua conta foi suspensa. Fale com contato@vuumbora.com.br';
    case null:
      return 'Você ficou offline. Fique online para voltar a receber corridas.';
  }
}

export function onlineToggleErrorMessage(error: ApiError): OnlineToggleErrorInfo {
  if (error.kind === 'unavailable' && error.code === 'denied') {
    return { message: 'Permita o acesso à localização do aparelho para ficar online.', openSettings: true };
  }
  if (error.kind === 'unavailable' && error.code === 'services_disabled') {
    return { message: 'Ative o GPS do aparelho para ficar online.', openSettings: false };
  }
  if (error.kind === 'unavailable' && (error.code === 'timeout' || error.code === 'position_unavailable')) {
    return { message: 'Não conseguimos encontrar sua localização. Vá para um lugar aberto e tente de novo.', openSettings: false };
  }
  if (error.kind === 'conflict' && error.reason === 'driver_not_approved') {
    return { message: 'Seu cadastro ainda não foi aprovado.', openSettings: false };
  }
  if (error.kind === 'conflict' && error.reason === 'document_expired') {
    return { message: 'Um documento do seu cadastro venceu — atualize para ficar online.', openSettings: false };
  }
  if (error.kind === 'conflict' && error.reason === 'offer_pending') {
    return { message: 'Responda a oferta pendente antes de ficar offline.', openSettings: false };
  }
  if (error.kind === 'network') {
    return { message: 'Sem conexão. Tente de novo.', openSettings: false };
  }
  return { message: 'Não foi possível atualizar seu status agora. Tente de novo.', openSettings: false };
}
