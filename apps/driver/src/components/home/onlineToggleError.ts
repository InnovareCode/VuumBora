/**
 * M05/F06 (`docs/plano-m5.md` §5) — texto do aviso quando `setDriverAvailability` falha: permissão de
 * localização negada, GPS desligado, sem sinal, ou a recusa do próprio servidor (cadastro não aprovado,
 * documento vencido, oferta pendente). Antes disso a tela só dava `console.warn` — achado real (a pessoa
 * tocava "Ficar online" e nada parecia acontecer). `action` diz que botão a tela mostra: `open_settings`
 * só quando o motivo SÓ se resolve nas configurações do aparelho; `go_photo`/`go_selfie` levam à tela da
 * foto/selfie (contrato da foto do motorista, 01/01/2027); o resto é "Tentar de novo".
 */
import type { ApiError } from '@vuumbora/api-client';
import type { DriverAvailabilitySnapshot } from '@vuumbora/api-client/driver';
import { formatClockTime } from '../../utils/offerFormat';

export type OnlineToggleErrorAction = 'retry' | 'open_settings' | 'go_photo' | 'go_selfie';

export interface OnlineToggleErrorInfo {
  readonly message: string;
  readonly action: OnlineToggleErrorAction;
}

/**
 * O servidor desligou o motorista sem ele pedir: diz o porquê e o que fazer. `selfie_required` é o
 * contrato da foto do motorista (01/01/2027): o passageiro não reconheceu quem chegou, ou a selfie de
 * conferência não deu para ver — NUNCA diz que foi um passageiro que avisou, e a corrida em andamento
 * (se houver) continua normal; só o "ficar online" de novo depende da selfie nova.
 */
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
    case 'selfie_required':
      return 'Confirme que é você com uma selfie para voltar a receber corridas.';
    case null:
      return 'Você ficou offline. Fique online para voltar a receber corridas.';
  }
}

/** Só `selfie_required` tem ação própria (a selfie nova); o resto some sozinho ao ligar de novo. */
export function forcedOfflineAction(reason: Pick<DriverAvailabilitySnapshot, 'reason'>['reason']): 'go_selfie' | undefined {
  return reason === 'selfie_required' ? 'go_selfie' : undefined;
}

export function onlineToggleErrorMessage(error: ApiError): OnlineToggleErrorInfo {
  if (error.kind === 'unavailable' && error.code === 'denied') {
    return { message: 'Permita o acesso à localização do aparelho para ficar online.', action: 'open_settings' };
  }
  if (error.kind === 'unavailable' && error.code === 'services_disabled') {
    return { message: 'Ative o GPS do aparelho para ficar online.', action: 'retry' };
  }
  if (error.kind === 'unavailable' && (error.code === 'timeout' || error.code === 'position_unavailable')) {
    return { message: 'Não conseguimos encontrar sua localização. Vá para um lugar aberto e tente de novo.', action: 'retry' };
  }
  if (error.kind === 'conflict' && error.reason === 'driver_not_approved') {
    return { message: 'Seu cadastro ainda não foi aprovado.', action: 'retry' };
  }
  if (error.kind === 'conflict' && error.reason === 'document_expired') {
    return { message: 'Um documento do seu cadastro venceu — atualize para ficar online.', action: 'retry' };
  }
  if (error.kind === 'conflict' && error.reason === 'offer_pending') {
    return { message: 'Responda a oferta pendente antes de ficar offline.', action: 'retry' };
  }
  if (error.kind === 'conflict' && error.reason === 'photo_required') {
    return { message: 'Tire sua foto para ficar online. O passageiro confere quem está chegando.', action: 'go_photo' };
  }
  if (error.kind === 'conflict' && error.reason === 'photo_under_review') {
    return { message: 'Sua foto está em análise. Assim que for aprovada, você pode ficar online.', action: 'retry' };
  }
  if (error.kind === 'conflict' && error.reason === 'selfie_required') {
    return { message: 'Confirme que é você com uma selfie para ficar online.', action: 'go_selfie' };
  }
  if (error.kind === 'network') {
    return { message: 'Sem conexão. Tente de novo.', action: 'retry' };
  }
  return { message: 'Não foi possível atualizar seu status agora. Tente de novo.', action: 'retry' };
}
