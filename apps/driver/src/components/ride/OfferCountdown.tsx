import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { tabularNums, textStyle, theme, tokens, useSecondsUntil } from '@vuumbora/ui';

const DEFAULT_SIZE = 44;
/** Últimos 5 s: `role.warning`, nunca cor sozinha — o número continua lendo o segundo certo. */
const WARNING_THRESHOLD_S = 5;
/** A partir daqui o número ganha a letra do corpo (16), não mais `caption` (12) — achado do dono em
 * 31/12/2026 (onda 2, lote 1): "a contagem maior" na oferta, a tela que mais importa. */
const BODY_TEXT_THRESHOLD = 56;

export interface OfferCountdownProps {
  /** Vem do servidor (`RideOffer.expiresAt`, M06 §0): o contador visual NUNCA é fonte de verdade. */
  readonly expiresAt: string;
  /** Duração total da oferta (§5.4: 15 s) — só para a fração do anel, não para decidir expiração. */
  readonly totalSeconds: number;
  /** Diâmetro do anel, em pt — default 44 (tamanho de sempre, cabeçalho). A oferta (M06) usa um maior. */
  readonly size?: number;
  readonly testID?: string;
}

/**
 * C-14 — anel de contagem regressiva da oferta (M06 §4): traço que esvazia de forma linear,
 * últimos 5 s em `role.warning`. `useSecondsUntil` (`@vuumbora/ui`) já resolve pelo INSTANTE
 * (`expiresAt`), não por um `setInterval` que recomeçaria do total ao reabrir a tela.
 */
export const OfferCountdown = memo(function OfferCountdown({ expiresAt, totalSeconds, size = DEFAULT_SIZE, testID }: OfferCountdownProps) {
  const secondsLeft = useSecondsUntil(Date.parse(expiresAt));
  const warning = secondsLeft <= WARNING_THRESHOLD_S;
  const fraction = totalSeconds > 0 ? Math.max(0, Math.min(1, secondsLeft / totalSeconds)) : 0;
  const color = warning ? theme.role.warning : theme.role.textPrimary;
  const stroke = Math.max(3, Math.round(size / 14));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  return (
    <View
      style={[styles.root, { width: size, height: size }]}
      testID={testID}
      accessibilityRole="timer"
      accessibilityLabel={`Tempo para responder: ${secondsLeft} segundos`}
      accessibilityLiveRegion={warning ? 'assertive' : 'none'}
    >
      {/* Gira o SVG inteiro por `style` (RN puro), não o `Circle` por `rotation`/`origin`
          (react-native-svg): no web, `rotation`+`origin` viravam um `transform-origin` com a
          sintaxe errada ("22  22", sem unidade) — o DOM acusava "Invalid DOM property
          `transform-origin`", e o aviso de desenvolvimento (LogBox) cobria o "Recusar" por cima,
          interceptando o toque. Girar o `<Svg>` por fora não passa por esse caminho. */}
      <Svg width={size} height={size} style={[StyleSheet.absoluteFill, styles.rotated]}>
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={tokens.color.border.default} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={`${circumference * fraction} ${circumference}`}
          strokeLinecap="round"
        />
      </Svg>
      <Text style={[size >= BODY_TEXT_THRESHOLD ? styles.textBody : styles.text, { color }]}>{Math.max(secondsLeft, 0)}s</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { alignItems: 'center', justifyContent: 'center' },
  // Começa no topo (12h), não aos 3h (padrão do SVG): gira o desenho inteiro, não o traço.
  rotated: { transform: [{ rotate: '-90deg' }] },
  text: { ...textStyle('bold', 'caption'), ...tabularNums },
  textBody: { ...textStyle('bold', 'body'), ...tabularNums },
});
