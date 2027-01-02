import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme, tokens } from '@vuumbora/tokens';
import { RouteMarkerIcon } from './RouteMarkerIcon';
import type { RideMarkerKind } from './RideMapMarker';
import { textStyle } from './typography';
import { useLargeText } from './useLargeText';

export interface RouteProgressBarProps {
  readonly originLabel: string;
  readonly destinationLabel: string;
  /**
   * Qual dos três ícones do mapa marca cada ponta (ver `RideMapMarker`) — nunca ponto nem alfinete.
   * `undefined`: ponta sem marco fixo (ex. "a caminho", onde a origem é só de onde o motorista saiu,
   * sem ponto de referência) — fica só o texto do rótulo.
   */
  readonly originKind?: RideMarkerKind | undefined;
  readonly destinationKind?: RideMarkerKind | undefined;
  /**
   * 0 a 1. `null` sem posição real (docs/visual-seis-regras.md: "sem posição real, a barra fica
   * parada e sem carrinho — nunca progresso inventado"): a barra vira um traço parado, sem
   * preenchimento nem carrinho. Ver `useRouteProgress` para como calcular isto com honestidade.
   */
  readonly progress: number | null;
  /**
   * Opt-in, padrão `1` (comportamento intacto pra quem não passar nada — `apps/driver` inclusive):
   * quantas linhas o DESTINO pode usar antes de cortar com reticências. Achado do dono em zoom,
   * 31/12/2026 (P09, InProgressPanel do passageiro): endereço real cortava no meio e não aparecia
   * inteiro em lugar nenhum da tela — 1 linha é curto demais pra endereço de Natal com bairro.
   */
  readonly destinationLines?: number;
  readonly testID?: string;
}

const END_ICON_SIZE = 18;
const CAR_ICON_SIZE = 24;

/**
 * "Trajeto em uma linha" (docs/visual-seis-regras.md, complementa a peça principal do vidro em
 * camadas, §5): origem à esquerda, destino à direita, uma barra entre os dois com o carrinho na
 * posição real — com os MESMOS três ícones do mapa (`RideMapMarker`), ordem do dono em 31/12/2026
 * ("não pode se perder"). Substitui o traço sem contexto que existia antes (`TripProgressBar`,
 * passageiro).
 */
export const RouteProgressBar = memo(function RouteProgressBar({
  originLabel,
  destinationLabel,
  originKind,
  destinationKind,
  progress,
  destinationLines = 1,
  testID,
}: RouteProgressBarProps) {
  const { large, lines } = useLargeText();
  const clamped = progress === null ? null : Math.min(1, Math.max(0, progress));
  return (
    <View style={styles.block} testID={testID}>
      <View style={[styles.labelRow, destinationLines > 1 || large ? styles.labelRowWrap : undefined]}>
        <View style={styles.endpoint}>
          {originKind ? <RouteMarkerIcon kind={originKind} size={END_ICON_SIZE} /> : null}
          <Text style={styles.label} numberOfLines={1}>
            {originLabel}
          </Text>
        </View>
        <View style={[styles.endpoint, styles.endpointEnd]}>
          {destinationKind ? <RouteMarkerIcon kind={destinationKind} size={END_ICON_SIZE} /> : null}
          <Text style={[styles.label, styles.labelEnd]} numberOfLines={lines(destinationLines)}>
            {destinationLabel}
          </Text>
        </View>
      </View>
      <View
        style={styles.track}
        {...(clamped !== null
          ? {
              accessibilityRole: 'progressbar' as const,
              accessibilityValue: { min: 0, max: 100, now: Math.round(clamped * 100) },
              accessibilityLabel: `Trajeto de ${originLabel} até ${destinationLabel}, ${Math.round(clamped * 100)}% andado`,
            }
          : {})}
      >
        {clamped !== null ? <View style={[styles.fill, { width: `${clamped * 100}%` }]} /> : null}
        {clamped !== null ? (
          <View style={[styles.carMarker, { left: `${clamped * 100}%` }]}>
            <RouteMarkerIcon kind="driver" size={CAR_ICON_SIZE} />
          </View>
        ) : null}
      </View>
    </View>
  );
});

const TRACK_HEIGHT = 4;

const styles = StyleSheet.create({
  block: { gap: theme.spacing['2'] },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing['2'] },
  // `destinationLines>1`: alinha pelo TOPO (não centralizado) — com 2 linhas no destino, centralizar
  // empurraria o ícone/texto da origem (1 linha) pro meio do bloco todo, descolado da 1ª linha dele.
  labelRowWrap: { alignItems: 'flex-start' },
  // Origem: texto curto e fixo ("Embarque", "Motorista") — NUNCA encolhe (achado real, sonda:
  // "Embarque" cortava pra "Embarqu…" dividindo o aperto meio a meio com o destino). Só o destino
  // (endereço de verdade, variável) absorve o aperto e corta com reticências.
  endpoint: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['1'], flexShrink: 0 },
  // Bandeira colada ao endereço, bloco inteiro alinhado à direita (achado do dono, 31/12/2026: com
  // `row-reverse` + texto em 2 linhas, o texto da Text (que vira bloco pra caber o recorte de
  // `numberOfLines`) ocupava TODO o espaço sobrando da `flex:1`, e o alinhamento à direita acontecia
  // SÓ dentro dessa caixa larga — a bandeira ficava colada na borda esquerda dela, longe das letras.
  // Fix: ordem normal (ícone, DEPOIS texto, igual a origem) + `justifyContent:'flex-end'` empacota
  // os DOIS como grupo na borda direita, e o texto (`flexGrow:0`) nunca estica além do que o
  // conteúdo pede — só encolhe (`flexShrink`) quando precisa.
  endpointEnd: { flex: 1, minWidth: 0, flexShrink: 1, justifyContent: 'flex-end', alignItems: 'flex-start' },
  label: { flexShrink: 1, color: theme.role.textSecondary, ...textStyle('medium', 'caption') },
  labelEnd: { textAlign: 'left', flexGrow: 0 },
  track: {
    height: TRACK_HEIGHT,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.role.edgeTop,
    overflow: 'visible',
    justifyContent: 'center',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: theme.radius.pill,
    backgroundColor: tokens.color.map.route,
  },
  carMarker: {
    position: 'absolute',
    top: '50%',
    marginLeft: -CAR_ICON_SIZE / 2,
    marginTop: -CAR_ICON_SIZE / 2,
  },
});
