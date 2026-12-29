/**
 * M05/F06 (`docs/plano-m5.md` §5) — texto do aviso quando `setDriverAvailability` falha: permissão de
 * localização negada, GPS desligado, sem sinal, ou a recusa do próprio servidor (cadastro não aprovado,
 * documento vencido, oferta pendente). Antes disso a tela só dava `console.warn` — achado real (a pessoa
 * tocava "Ficar online" e nada parecia acontecer). `openSettings` só quando o motivo SÓ se resolve nas
 * configurações do aparelho; o resto tem "Tentar de novo" como a própria ação.
 */
import type { ApiError } from '@vuumbora/api-client';

export interface OnlineToggleErrorInfo {
  readonly message: string;
  readonly openSettings: boolean;
}

export function onlineToggleErrorMessage(error: ApiError): OnlineToggleErrorInfo {
  if (error.kind === 'unavailable' && error.code === 'denied') {
    return { message: 'Permita o acesso à localização do aparelho para ficar online.', openSettings: true };
  }
  if (error.kind === 'unavailable' && error.code === 'services_disabled') {
    return { message: 'Ative o GPS do aparelho para ficar online.', openSettings: false };
  }
  if (error.kind === 'unavailable' && (error.code === 'timeout' || error.code === 'position_unavailable')) {
    return { message: 'Não conseguimos encontrar sua localização agora. Tente de novo.', openSettings: false };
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
