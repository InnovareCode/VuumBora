/**
 * ButtonCore — base interna de PrimaryButton/SecondaryButton/DangerButton.
 * Não é exportada por `index.ts`. Centraliza os 5 estados exigidos pelo DS:
 * padrão, pressionado, desabilitado (cores sólidas, sem opacidade), carregando
 * (spinner substitui o rótulo, interação bloqueada) e erro (borda `dangerFill`
 * + legenda com ícone, nunca só cor).
 *
 * Direção de arte (docs/direcao-de-arte.md §4/§5/§9 item 3): o botão primário (CTA)
 * ganhou gradiente de marca, o "brilho" de 1px em cima/embaixo medido na referência
 * (nunca um halo) e sombra escura própria. O secundário ganhou a borda iluminada de
 * cima (item 2) e o gradiente sutil de superfície (mesmo token do botão cheio do
 * motorista, "Recusar" — ver §3.1 do doc).
 */
import { memo, useCallback, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { theme, tokens, type BoxShadowValue } from '@vuumbora/tokens';
import { withAlpha } from './colorAlpha';
import { gradientColors, gradientLocations } from './gradient';
import { PressableScale, type PressableScaleRenderState } from './PressableScale';
import { glyphStyle, textStyle } from './typography';
import { focusRingLayerStyle, NO_BROWSER_OUTLINE, useKeyboardFocusRing } from './useFocusRing';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'neutral' | 'success';
/** `prominent` força a altura de CTA principal (56pt, 52 com janela curta) em qualquer variante — §15: "Recusar e Aceitar da mesma altura" (M6). `primary` já é `prominent` por padrão. */
export type ButtonSize = 'default' | 'prominent';

const CTA_COLORS = gradientColors(theme.gradient.cta);
const CTA_LOCATIONS = gradientLocations(theme.gradient.cta);
const OVERLAY_COLORS = gradientColors(theme.gradient.surfaceOverlay);
const OVERLAY_LOCATIONS = gradientLocations(theme.gradient.surfaceOverlay);

// Fundo tingido do botão "danger" (auditoria A3: "rgba(208,42,56,.10)") — calculado a
// partir do token, nunca um HEX literal (ver colorAlpha.ts).
const DANGER_TINT = withAlpha(theme.role.dangerFill, 0.1);

// Mesma ideia para o "secondary" na cor da marca (docs/visual-seis-regras.md, "Botões na cor da
// marca", 31/12/2026): toque dá um lavado de amarelo bem fraco, nunca um fundo cinza.
const SECONDARY_TINT = withAlpha(theme.role.ctaBackground, 0.12);

// "neutral" (docs/visual-seis-regras.md, "Botões na cor da marca", 31/12/2026: "Google neutro" —
// é a única ação da tela que não pode levar a cor da marca, porque o logo colorido do Google JÁ é
// a identidade visual exigida pelas diretrizes dele). Toque dá um lavado neutro, não amarelo.
const NEUTRAL_TINT = withAlpha(theme.role.textPrimary, 0.06);

// Anel de foco de teclado, FORA do botão com vão de 2pt: separa o botão do fundo escuro sem tocar no rótulo, na borda de
// contorno nem no gradiente. O contorno padrão do navegador some no WebKit (1,08:1) — ver `useFocusRing.ts`.
// CAMADA (último filho) e não `outline` do `Pressable`: a sombra do CTA mora no filho (gradiente) e, pintada depois do
// contorno do pai, escurecia a base do anel ("anel cortado embaixo", Íris — M10 e outras; ver `focusRingLayerStyle`).
const FOCUS_RING_LAYER = focusRingLayerStyle('outside', theme.radius.md);

// "Brilho" do CTA medido na referência: 1px claro em cima + 1px quente embaixo,
// NUNCA halo (ver docs/direcao-de-arte.md §0/§4). `boxShadow` com `inset` é a única
// forma do RN desenhar isso sem camada extra — confirmado com fonte da própria
// react-native@0.88.1 (ReactAndroid tem Drawables nativos dedicados a inset/outset
// box-shadow: InsetBoxShadowDrawable.kt/OutsetBoxShadowDrawable.kt). Não é só prop
// experimental de web; ainda assim, ninguém validou num Android físico — ver
// PENDÊNCIAS do handoff da Lyra antes de espalhar esta técnica para mais componentes.
const CTA_SHADOW: readonly BoxShadowValue[] = [
  ...theme.elevation.cta,
  { offsetX: 0, offsetY: 1, color: tokens.color.highlight.ctaRimLight, inset: true },
  { offsetX: 0, offsetY: -1, color: tokens.color.highlight.ctaRimWarm, inset: true },
];

// "success" (pedido do dono, 31/12/2026: "Finalizar corrida" verde com texto branco): cheio e chapado.
const SUCCESS_DISABLED = withAlpha(theme.role.successFill, 0.45);

export interface ButtonCoreProps {
  readonly variant: ButtonVariant;
  readonly label: string;
  /** Ícone à esquerda do rótulo (cor já resolvida pelo chamador). Oculto durante `loading`. */
  readonly icon?: ReactNode;
  readonly onPress?: (event: GestureResponderEvent) => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly error?: boolean;
  readonly errorMessage?: string;
  /** `prominent`: altura de CTA (56/52pt) mesmo em `secondary`/`danger` — ver `ButtonSize`. */
  readonly size?: ButtonSize;
  /**
   * Opt-in, só `variant="primary"`: fundo `ctaBackground` CHAPADO — sem gradiente, sem o "brilho"
   * de 1px e sem `CTA_SHADOW` (`docs/layout-mapa-painel.md`, pedido do dono em 30/12/2026: "botão
   * principal chapado... sem degradê, brilho nem sombra"). Padrão (`false`): comportamento intacto,
   * o gradiente de marca de sempre — só as telas da moldura "mapa e painel" usam `flat`.
   */
  readonly flat?: boolean;
  /**
   * Opt-in: preenchimento horizontal reduzido (`spacing['2']`, não `spacing['6']`) — pra botões
   * lado a lado numa metade de largura estreita (`docs/layout-mapa-painel.md`: "Ligar 190" e
   * "Cancelar corrida" numa linha cada, inclusive em 320px). Padrão (`false`): preenchimento intacto.
   */
  readonly compactPadding?: boolean;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

interface VisualState {
  readonly text: string;
  readonly borderColor: string;
  readonly borderTopColor: string;
  readonly borderWidth: number;
  /** Só o variant="primary": fundo é gradiente cheio de marca, não cor plana. */
  readonly ctaGradient: boolean;
  /** Só o variant="secondary": fundo é o gradiente sutil de superfície (§3.1, botão cheio). */
  readonly overlayGradient: boolean;
  readonly flatBackground: string | undefined;
}

function getVisualState(variant: ButtonVariant, pressed: boolean, disabled: boolean, error: boolean, flat: boolean): VisualState {
  // danger é o único contorno que ainda vira neutro ao desabilitar — cancelar/recusar apagado não
  // precisa "quase parecer a ação principal" (docs/visual-seis-regras.md, "Botões na cor da marca").
  if (variant === 'success') {
    return {
      text: disabled ? theme.role.textSecondary : theme.role.onFill,
      borderColor: 'transparent',
      borderTopColor: 'transparent',
      borderWidth: 0,
      ctaGradient: false,
      overlayGradient: false,
      flatBackground: disabled ? SUCCESS_DISABLED : theme.role.successFill,
    };
  }
  if (disabled) {
    if (variant === 'danger') {
      return {
        text: theme.role.textMuted,
        borderColor: flat ? 'transparent' : theme.role.borderControl,
        borderTopColor: flat ? 'transparent' : theme.role.borderControl,
        borderWidth: flat ? 0 : 1.5,
        ctaGradient: false,
        overlayGradient: false,
        flatBackground: theme.role.surfaceElevated,
      };
    }
    if (variant === 'neutral') {
      return {
        text: theme.role.textMuted,
        borderColor: theme.role.border,
        borderTopColor: theme.role.border,
        borderWidth: 1.5,
        ctaGradient: false,
        overlayGradient: false,
        flatBackground: undefined,
      };
    }
    // "O mesmo amarelo apagado, com o texto ainda legível, nunca cinza solto" — primary (fundo
    // apagado, texto navy de sempre) e secondary (contorno e texto apagados, sem fundo).
    return {
      text: variant === 'primary' ? theme.role.ctaText : theme.role.accentTextMuted,
      borderColor: variant === 'secondary' ? theme.role.ctaMuted : 'transparent',
      borderTopColor: variant === 'secondary' ? theme.role.ctaMuted : 'transparent',
      borderWidth: variant === 'secondary' ? 1.5 : 0,
      ctaGradient: false,
      overlayGradient: false,
      flatBackground: variant === 'primary' ? theme.role.ctaMuted : undefined,
    };
  }

  switch (variant) {
    case 'primary':
      return {
        text: theme.role.ctaText,
        borderColor: 'transparent',
        borderTopColor: 'transparent',
        borderWidth: 0,
        ctaGradient: !pressed && !flat,
        overlayGradient: false,
        // Pressionado = brand.yellowPressed chapado (sem gradiente) — medido na referência.
        // `flat`: sempre chapado em `ctaBackground` (sem gradiente), mesmo sem pressionar.
        flatBackground: pressed ? theme.role.ctaBackgroundPressed : flat ? theme.role.ctaBackground : undefined,
      };
    case 'secondary':
      // "Botões na cor da marca" (31/12/2026): borda e texto no amarelo da paleta, sem fundo cinza —
      // vale sobre a régua antiga (contorno neutro + gradiente sutil de superfície).
      return {
        text: error ? theme.role.textPrimary : theme.role.accentText,
        borderColor: error ? theme.role.dangerFill : theme.role.ctaBackground,
        borderTopColor: error ? theme.role.dangerFill : theme.role.ctaBackground,
        borderWidth: 1.5,
        ctaGradient: false,
        overlayGradient: false,
        flatBackground: pressed && !error ? SECONDARY_TINT : undefined,
      };
    case 'neutral':
      // Contorno e texto neutros (cinza), sem a cor da marca — é o logo colorido do Google que dá
      // identidade ao botão, não a paleta do app. Toque: lavado neutro bem fraco (`NEUTRAL_TINT`),
      // igual ideia do "secondary", só que sem amarelo.
      return {
        text: theme.role.textPrimary,
        borderColor: theme.role.border,
        borderTopColor: theme.role.border,
        borderWidth: 1.5,
        ctaGradient: false,
        overlayGradient: false,
        flatBackground: pressed ? NEUTRAL_TINT : undefined,
      };
    case 'danger':
      // Direção de arte §3.1: cancelar não é a ação principal da tela — contorno
      // vermelho + fundo levemente tingido (nunca vermelho cheio, que virava o maior
      // bloco de cor da tela e competia com o CTA — auditoria A3). Texto em `danger`
      // (claro, para o contorno); borda e tingimento usam `dangerFill` como referência
      // de cor, igual à régua do botão secundário (borda cheia, fundo a 10%).
      // `flat` (opt-in, pedido do dono em 30/12/2026 pra "Cancelar corrida" lado a lado com "Ligar
      // 190"): fundo NEUTRO (`surfaceElevated`, não o tingido vermelho) e sem borda — o padrão
      // (borda + tingido) continua intacto pra quem não passar `flat`.
      return {
        text: theme.role.danger,
        borderColor: flat ? 'transparent' : theme.role.dangerFill,
        borderTopColor: flat ? 'transparent' : theme.role.dangerFill,
        borderWidth: flat ? 0 : 1.5,
        ctaGradient: false,
        overlayGradient: false,
        flatBackground: flat ? theme.role.surfaceElevated : DANGER_TINT,
      };
  }
}

export const ButtonCore = memo(function ButtonCore({
  variant,
  label,
  icon,
  onPress,
  disabled = false,
  loading = false,
  error = false,
  errorMessage,
  size,
  flat = false,
  compactPadding = false,
  accessibilityLabel,
  testID,
}: ButtonCoreProps) {
  const isInteractive = !disabled && !loading;
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const { height: windowHeight } = useWindowDimensions();
  // Direção de arte §6/§9 item 3: 56pt de altura para o CTA principal, 52 quando a
  // altura da janela aperta (< 640pt) — mesma régua usada para o onboarding. `primary`
  // é sempre proeminente; `secondary`/`danger` só quando `size="prominent"` (§15: botões
  // da mesma linha de decisão precisam da mesma altura, ex. Recusar/Aceitar em M6).
  const primaryHeight = windowHeight < 640 ? theme.layout.buttonHeight : theme.layout.buttonHeightProminent;
  const isProminent = variant === 'primary' || size === 'prominent';

  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      if (!isInteractive) return;
      onPress?.(event);
    },
    [isInteractive, onPress]
  );

  return (
    <View>
      <PressableScale
        {...focusProps}
        onPress={handlePress}
        style={focusVisible ? NO_BROWSER_OUTLINE : undefined}
        disabled={!isInteractive}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled: !isInteractive, busy: loading }}
        aria-busy={loading}
        testID={testID}
      >
        {({ pressed }: PressableScaleRenderState) => {
          const v = getVisualState(variant, pressed, disabled, error, flat);
          const content = loading ? (
            <ActivityIndicator color={v.text} />
          ) : (
            <View style={styles.content}>
              {icon ? <View style={styles.icon}>{icon}</View> : null}
              <Text style={[styles.label, { color: v.text }]} numberOfLines={3}>
                {label}
              </Text>
            </View>
          );

          // boxShadow precisa estar NO MESMO elemento que tem o fundo/borderRadius —
          // numa View separada por fora, o shadow sai quadrado (sem acompanhar o radius).
          const base = [
            styles.base,
            isProminent ? { minHeight: primaryHeight } : undefined,
            compactPadding ? { paddingHorizontal: theme.spacing['2'] } : undefined,
            {
              borderColor: v.borderColor,
              borderTopColor: v.borderTopColor,
              borderWidth: v.borderWidth,
              opacity: (variant === 'danger' || variant === 'success') && pressed && isInteractive ? 0.85 : 1,
            },
            v.flatBackground ? { backgroundColor: v.flatBackground } : undefined,
            variant === 'primary' && !disabled && !flat ? { boxShadow: CTA_SHADOW } : undefined,
          ];

          const surface = v.ctaGradient ? (
            <LinearGradient colors={CTA_COLORS} locations={CTA_LOCATIONS} style={base}>
              {content}
            </LinearGradient>
          ) : v.overlayGradient ? (
            <LinearGradient colors={OVERLAY_COLORS} locations={OVERLAY_LOCATIONS} style={base}>
              {content}
            </LinearGradient>
          ) : (
            <View style={base}>{content}</View>
          );
          return (
            <>
              {/* Sem toque próprio: apertar troca o gradiente pelo fundo liso e destrói a view sob o dedo. Dentro de um
                  `Modal` no Android o "soltou" se perde com ela e o botão não age (30/12/2026, "Finalizar" travado). */}
              <View pointerEvents="none">{surface}</View>
              {focusVisible ? <View style={FOCUS_RING_LAYER} /> : null}
            </>
          );
        }}
      </PressableScale>
      {error && errorMessage ? (
        <View style={styles.errorRow} accessibilityRole="alert">
          <Text style={styles.errorGlyph}>✕</Text>
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  base: {
    minHeight: theme.layout.buttonHeight,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing['6'],
    // Só aparece quando o rótulo quebra em duas linhas: numa linha só quem manda é a altura mínima.
    paddingVertical: theme.spacing['2'],
  },
  content: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'] },
  icon: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  label: { ...textStyle('semibold', 'body'), textAlign: 'center' },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['1'],
    marginTop: theme.spacing['1'],
  },
  // Glifo (✕): fonte do sistema de propósito — ver nota em typography.ts.
  errorGlyph: { color: theme.role.danger, ...glyphStyle(theme.typography.weight.bold, 'small') },
  errorText: { color: theme.role.danger, ...textStyle('regular', 'small') },
});
