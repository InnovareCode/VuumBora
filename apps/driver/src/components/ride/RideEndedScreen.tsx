import { useEffect } from 'react';
import { router } from 'expo-router';
import { EmptyState, PanelScreen, PrimaryButton } from '@vuumbora/ui';
import { subscribeCurrentOffer } from '../../ride/driverRideClient';
import { useAutoReturn } from '../../utils/useAutoReturn';

const AUTO_RETURN_S = 10;
const backToPanel = () => router.dismissTo('/');

/**
 * A corrida acabou sem ser finalizada (cancelada ou passada adiante). Volta sozinha ao painel, e na hora se chegar uma
 * oferta: `/oferta` não abre por cima de `/corrida`, então parado aqui o motorista perdia a corrida sem ver.
 */
export function RideEndedScreen({ title, autoReturn }: { readonly title: string; readonly autoReturn: boolean }) {
  const returnIn = useAutoReturn(autoReturn, AUTO_RETURN_S, backToPanel);

  useEffect(() => {
    if (!autoReturn) return undefined;
    return subscribeCurrentOffer((event) => {
      if (event.type === 'offer.created') backToPanel();
    });
  }, [autoReturn]);

  return (
    <PanelScreen title="Corrida encerrada" testID="corrida-screen">
      <EmptyState
        title={title}
        action={
          <PrimaryButton
            flat
            label={returnIn === null ? 'Voltar ao painel' : `Voltar ao painel (${returnIn}s)`}
            accessibilityLabel="Voltar ao painel"
            onPress={backToPanel}
            testID="back-to-panel-button"
          />
        }
        testID="corrida-passageiro-cancelou"
      />
    </PanelScreen>
  );
}
