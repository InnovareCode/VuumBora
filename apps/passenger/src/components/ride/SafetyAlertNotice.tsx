import { memo } from 'react';
import { InlineAlert } from '@vuumbora/ui';
import type { SafetyAlertState } from '../../ride/useSafetyAlert';

/** Diz se a central recebeu o alerta. Só afirma que recebeu com a confirmação do servidor; o socorro é sempre o 190. */
export const SafetyAlertNotice = memo(function SafetyAlertNotice({ state }: { readonly state: SafetyAlertState }) {
  if (state === 'sent') return <InlineAlert tone="success" title="A VuumBora recebeu seu alerta." message="Para socorro imediato, fale com o 190." testID="safety-alert-sent" />;
  if (state === 'failed') return <InlineAlert tone="warning" title="A VuumBora não recebeu seu alerta." message="Fale com o 190. Toque de novo em Ligar 190 para tentar avisar." testID="safety-alert-failed" />;
  return null;
});
