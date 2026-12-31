import { memo, useState } from 'react';
import { Phone } from 'lucide-react-native';
import { uuid } from 'expo';
import type { TripId } from '@vuumbora/domain';
import { InlineAlert, ListRow, SecondaryButton, theme } from '@vuumbora/ui';
import { passengerRide } from '../../ride/passengerRideClient';
import { EMERGENCY_PHONE, openEmergencyDialer } from '../../support/supportChannels';

export interface EmergencyCallRowProps {
  /** Corrida ATUAL, pro alerta em paralelo (M5 §8). Sem ela (fora de corrida), só o 190 discador. */
  readonly tripId?: TripId | undefined;
  /**
   * `true`: botão compacto (`docs/layout-mapa-painel.md`, "Ligar 190 e Cancelar corrida lado a
   * lado") para ficar ao lado do botão de cancelar no rodapé do painel — em vez da linha de lista
   * cheia (`ListRow`), usada nas demais telas. Contorno amarelo desde `docs/visual-seis-regras.md`,
   * "Botões na cor da marca" (31/12/2026) — revoga o "sem amarelo" de quando foi decidido (PP-11).
   */
  readonly compact?: boolean;
  readonly testID?: string;
}

/**
 * "Ligar 190" (PP-11, decidida pelo dono em 22/11/2026, `docs/decisoes-do-dono.md:1023-1027`) —
 * compartilhado por P08 e P09. MESMO texto e tom da P14 (`ajuda.tsx`): o aparelho liga direto
 * para a Polícia Militar, nunca sugere que a VuumBora é avisada — "Compartilhar viagem" (S4)
 * continua fora até existir `POST /v1/trips/:id/share`. Mensagem/ligar para o MOTORISTA
 * continuam ocultos (decisão 11) — isto é só a chamada de emergência.
 *
 * M5 §8: "discar vem primeiro e não depende da rede" — o discador abre ANTES de qualquer chamada
 * de rede; o registro do alerta (`SafetyPort.raiseAlert`) só então dispara EM PARALELO, sem o
 * botão esperar por ele (dispare e esqueça — a porta já guarda e repete se falhar, §8). Com
 * `tripId`, a UI nunca espera a resposta do alerta pra não atrasar o discador em nada.
 */
export const EmergencyCallRow = memo(function EmergencyCallRow({ tripId, compact = false, testID }: EmergencyCallRowProps) {
  const [failed, setFailed] = useState(false);

  async function handlePress() {
    setFailed(false);
    // O discador é CHAMADO primeiro (PP-11) — o alerta dispara em seguida, SEM esperar a volta do
    // discador (§8: "em paralelo, sem esperar"), pra não atrasar nada que dependa da rede.
    const dialerPromise = openEmergencyDialer();
    if (tripId) {
      passengerRide.safetyPort.raiseAlert(tripId, {}, uuid.v4()).catch(() => {
        // Dispare e esqueça (mesmo padrão de `cancelActiveRide`): falhou, a porta real guarda e
        // repete (§8) — o discador já abriu, e é ele que importa nesta tela.
      });
    }
    const ok = await dialerPromise;
    if (!ok) setFailed(true);
  }

  return (
    <>
      {compact ? (
        <SecondaryButton
          flat
          label={`Ligar ${EMERGENCY_PHONE}`}
          icon={<Phone size={18} color={theme.role.ctaBackground} strokeWidth={1.75} />}
          onPress={() => void handlePress()}
          accessibilityLabel={`Ligar ${EMERGENCY_PHONE}, abre o discador`}
          // Preenchimento reduzido: ao lado de "Cancelar corrida" numa metade de 320px, o padrão
          // (spacing['6']) sozinho já tomava mais largura que o texto — "Ligar 190" quebrava em 2
          // linhas (medido, Playwright). Numa linha só (sem par), também cabe — não atrapalha.
          compactPadding
          {...(testID !== undefined ? { testID } : {})}
        />
      ) : (
        <ListRow
          icon={<Phone size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label={`Ligar ${EMERGENCY_PHONE}`}
          value="Polícia Militar, em emergência."
          valueLines={2}
          onPress={() => void handlePress()}
          accessibilityLabel={`Ligar ${EMERGENCY_PHONE}, abre o discador`}
          {...(testID !== undefined ? { testID } : {})}
        />
      )}
      {failed ? (
        <InlineAlert tone="warning" message="Este aparelho não faz ligações." testID={testID ? `${testID}-failure` : undefined} />
      ) : null}
    </>
  );
});
