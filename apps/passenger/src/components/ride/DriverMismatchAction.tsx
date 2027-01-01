import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { uuid } from 'expo';
import type { TripId } from '@vuumbora/domain';
import { ConfirmDialog, InlineAlert, LinkButton, theme } from '@vuumbora/ui';
import { passengerRide } from '../../ride/passengerRideClient';

export interface DriverMismatchActionProps {
  /** Sem corrida (defensivo, não devia acontecer aqui), o botão nem aparece. */
  readonly tripId?: TripId | undefined;
  readonly testID?: string;
}

/**
 * "Não é o motorista da foto" (0065, `docs/contrato-foto-motorista.md` §Passageiro) — botão
 * discreto no aceite e na chegada (`AssignedDriverPanel`). Confirma ANTES de avisar (consequência
 * real: "não entre no carro"), e depois do envio só aponta para os atalhos que JÁ existem no
 * rodapé da tela (Ligar 190, Cancelar corrida) — não duplica nenhum dos dois aqui.
 *
 * Falha de rede deixa o botão como estava (nunca unmount): o aviso de falha convive com o botão,
 * e tocar de novo tenta de novo, com uma `Idempotency-Key` nova — a porta (servidor real) trata um
 * segundo alerta para a MESMA corrida como o mesmo aviso, nunca dois.
 */
export const DriverMismatchAction = memo(function DriverMismatchAction({ tripId, testID }: DriverMismatchActionProps) {
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<'idle' | 'sent' | 'failed'>('idle');

  if (!tripId) return null;

  async function handleConfirm() {
    if (!tripId) return; // defensivo: tripId não muda depois de montado, já confirmado acima
    setConfirmVisible(false);
    setSubmitting(true);
    const result = await passengerRide.port.reportDriverMismatch(tripId, uuid.v4());
    setSubmitting(false);
    setOutcome(result.ok ? 'sent' : 'failed');
  }

  if (outcome === 'sent') {
    return (
      <InlineAlert
        tone="danger"
        title="Não entre no carro."
        message="Avisamos nossa equipe agora. Use “Ligar 190” ou “Cancelar corrida” abaixo se precisar."
        testID={testID ? `${testID}-sent` : undefined}
      />
    );
  }

  return (
    <View style={styles.block}>
      <LinkButton
        label="Não é o motorista da foto"
        onPress={() => setConfirmVisible(true)}
        role="button"
        disabled={submitting}
        accessibilityLabel="Avisar que quem chegou não é o motorista da foto"
        testID={testID}
      />
      {outcome === 'failed' ? (
        <InlineAlert tone="warning" message="Não conseguimos avisar agora. Tente de novo." testID={testID ? `${testID}-failure` : undefined} />
      ) : null}
      <ConfirmDialog
        visible={confirmVisible}
        title="Não é o motorista da foto?"
        description="Não entre no carro. Vamos avisar nossa equipe agora."
        confirmLabel="Avisar agora"
        cancelLabel="Voltar"
        destructive
        loading={submitting}
        onConfirm={() => void handleConfirm()}
        onCancel={() => setConfirmVisible(false)}
        {...(testID ? { testID: `${testID}-dialog` } : {})}
      />
    </View>
  );
});

const styles = StyleSheet.create({ block: { gap: theme.spacing['2'] } });
