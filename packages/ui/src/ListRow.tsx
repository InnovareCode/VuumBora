import { memo, type ReactNode } from 'react';
import { Check, ChevronRight } from 'lucide-react-native';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { theme } from '@vuumbora/tokens';
import { PressableScale } from './PressableScale';
import { SurfaceRaised } from './SurfaceRaised';
import { ToggleSwitch } from './ToggleSwitch';
import { textStyle } from './typography';
import { focusRingStyle, useKeyboardFocusRing } from './useFocusRing';
import { useLargeText } from './useLargeText';

export interface ListRowToggleProps {
  readonly value: boolean;
  readonly onValueChange: (next: boolean) => void;
}

export interface ListRowProps {
  readonly icon: ReactNode;
  readonly label: string;
  /** Valor exibido embaixo do rótulo (nunca ao lado — ver nota em `textBlock`). */
  readonly value?: string;
  /**
   * Quantas linhas o `value` pode ocupar antes de truncar com reticências. Padrão 1 (preserva
   * todo uso existente). Endereço completo (P04) precisa de 2 — ver
   * `bug_componente_reaproveitado_numberoflines_fixo` na memória da Lyra: um limite fixo sem
   * prop truncava endereço real que o caso original (rótulo curto) nunca previu.
   */
  readonly valueLines?: number;
  /** Linha vira interruptor: toda a linha é o alvo de toque. */
  readonly toggle?: ListRowToggleProps;
  /** Ação simples (ex.: navegar, "Limpar cache"). Ignorado quando `toggle` está presente. */
  readonly onPress?: () => void;
  /**
   * Opt-in: linha SEM cartão, para viver dentro de um painel (`PanelGroup`, `docs/layout-mapa-painel.md`): ícone em
   * disco, sem borda nem seta, e o toque acende o fundo e encolhe a linha. Padrão (`false`): cartão de sempre.
   */
  readonly bare?: boolean;
  /** Linha é uma opção de escolha única (rádio): mostra a marca de escolhida. Usar dentro de um `radiogroup`. */
  readonly selected?: boolean;
  /** `danger`: rótulo em vermelho, para ação que apaga ou encerra. */
  readonly tone?: 'default' | 'danger';
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

/**
 * Linha de lista transversal (C-08, `docs/padrao-premium-telas.md` §15/§18.1 item 2):
 * ícone em pastilha + rótulo/valor + (interruptor | chevron). Promovida de
 * `apps/passenger/src/components/shared/ListMenuRow.tsx` — perfil, configurações e
 * documentos dos dois apps usam a mesma linha.
 *
 * O comportamento de "seção sem destino real" (`unavailableMessage`/`UnavailableNoticeBanner`
 * do `ListMenuRow` original) não entrou aqui: é específico do passageiro e depende de um
 * componente que não mora em `packages/ui`. Quem precisar disso continua compondo por fora
 * (`{onPress: () => setNoticeVisible(true)}` + o próprio banner abaixo do `ListRow`) — esta
 * fatia não altera as telas que já usam o padrão antigo (`apps/*​/app` fora do escopo).
 */
export const ListRow = memo(function ListRow({
  icon,
  label,
  value,
  valueLines = 1,
  toggle,
  onPress,
  bare = false,
  selected,
  tone = 'default',
  accessibilityLabel,
  testID,
}: ListRowProps) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const { lines } = useLargeText();

  function handlePress() {
    if (toggle) {
      toggle.onValueChange(!toggle.value);
      return;
    }
    onPress?.();
  }

  const interactive = Boolean(toggle || onPress);
  const showChevron = interactive && !toggle && !bare && selected === undefined;

  // No web, o Pressable só trata a tecla Espaço em role `button`/`menuitem` (react-native-web,
  // `PressResponder`): `role="switch"` (linha com `toggle`) só alternaria com Enter — mesma causa
  // raiz do `OnlineToggle`/`ConsentCheckbox`. Rótulo (não-toggle) já é role `button`, Espaço funciona nativo.
  const spaceKeyProps =
    Platform.OS === 'web' && toggle
      ? ({
          onKeyDown: (event: { key: string; preventDefault: () => void }) => {
            if (event.key === ' ') {
              event.preventDefault(); // não rola a página
              handlePress();
            }
          },
        } as object)
      : {};

  const rowLabel =
    accessibilityLabel ?? (toggle ? `${label}${toggle.value ? ', ativado' : ', desativado'}` : value ? `${label}, ${value}` : label);

  const content = (
    <View style={styles.row}>
      <View style={bare ? styles.iconDisc : styles.iconBox}>{icon}</View>
      {/* `value` fica EMBAIXO do rótulo (bloco de texto flex:1), nunca como irmão de
          largura fixa na mesma linha — ver [[bug_flex_fixo_espreme_texto_flex1_vizinho]]
          na memória da Lyra: um rótulo longo dividindo linha com interruptor/chevron
          espremeria a 1 palavra em telas estreitas. */}
      <View style={styles.textBlock}>
        <Text style={[styles.label, tone === 'danger' && styles.labelDanger]} numberOfLines={lines(2)}>
          {label}
        </Text>
        {value ? (
          <Text style={styles.value} numberOfLines={lines(valueLines)}>
            {value}
          </Text>
        ) : null}
      </View>
      {toggle ? <ToggleSwitch value={toggle.value} {...(testID !== undefined ? { testID: `${testID}-switch` } : {})} /> : null}
      {selected === undefined ? null : (
        <View style={[styles.radio, selected && styles.radioSelected]}>
          {selected ? <Check size={14} color={theme.role.ctaText} strokeWidth={3} /> : null}
        </View>
      )}
      {showChevron ? <ChevronRight size={18} color={theme.role.textMuted} strokeWidth={2} /> : null}
    </View>
  );

  if (!interactive && bare) {
    return (
      <View style={[styles.bare, styles.bareOuter]} testID={testID}>
        {content}
      </View>
    );
  }

  if (!interactive) {
    return (
      <SurfaceRaised style={styles.card} testID={testID}>
        {content}
      </SurfaceRaised>
    );
  }

  const Touchable = bare ? PressableScale : Pressable;
  return (
    <Touchable
      {...spaceKeyProps}
      {...focusProps}
      onPress={handlePress}
      style={[bare && styles.bareOuter, focusVisible && FOCUS_RING]}
      accessibilityRole={toggle ? 'switch' : selected === undefined ? 'button' : 'radio'}
      // `aria-checked` direto (`switch` e `radio` exigem): o react-native-web não traduz `accessibilityState` para `aria-*`.
      aria-checked={toggle ? toggle.value : selected}
      accessibilityLabel={rowLabel}
      testID={testID}
    >
      {({ pressed }: { readonly pressed: boolean }) =>
        bare ? (
          <View style={[styles.bare, pressed && styles.barePressed]}>{content}</View>
        ) : (
          <SurfaceRaised style={[styles.card, pressed && styles.cardPressed]}>{content}</SurfaceRaised>
        )
      }
    </Touchable>
  );
});

// Anel de foco de teclado em volta da linha inteira (é ela o alvo, não só o interruptor), FORA dela, com o raio do cartão.
const FOCUS_RING = focusRingStyle('outside', theme.radius.lg);

const styles = StyleSheet.create({
  card: {
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    // Borda iluminada de cima (direção de arte §4/§9 item 2). Fundo: item 6 (`SurfaceRaised`).
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    paddingHorizontal: theme.spacing['4'],
    paddingVertical: theme.spacing['3'],
  },
  cardPressed: { opacity: 0.85 },
  // O fundo do toque passa 8 para cada lado do conteúdo, sem deslocar o texto do alinhamento do painel.
  bare: {
    minHeight: 64,
    justifyContent: 'center',
    borderRadius: theme.radius.lg,
    paddingHorizontal: theme.spacing['2'],
    paddingVertical: theme.spacing['3'],
  },
  bareOuter: { marginHorizontal: -theme.spacing['2'] },
  barePressed: { backgroundColor: theme.role.surfaceElevated },
  iconDisc: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.role.surfaceElevated,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  iconBox: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  textBlock: { flex: 1, gap: 2 },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.role.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioSelected: { backgroundColor: theme.role.ctaBackground, borderColor: theme.role.ctaBackground },
  label: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  labelDanger: { color: theme.role.danger },
  value: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
});
