import { memo, useImperativeHandle, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput as RNTextInput, View } from 'react-native';
import { ArrowUpDown, ChevronRight, X } from 'lucide-react-native';
import { RouteMarkerIcon, theme, textStyle, focusRingStyle, useKeyboardFocusRing, useLargeText } from '@vuumbora/ui';

// O <input> web ganharia o anel padrão do navegador (retângulo branco por cima do texto) além
// do destaque próprio do campo — mesma técnica do `InputCore` (`packages/ui/src/InputCore.tsx`).
const WEB_NO_INNER_OUTLINE = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null;

export interface RouteFieldProps {
  readonly value: string;
  readonly placeholder: string;
  readonly onChangeText: (text: string) => void;
  readonly onFocus: () => void;
  /** `false`: a linha mostra só texto (ex.: "Sua localização atual") — tocar nela chama `onPressLocked`. */
  readonly editable?: boolean;
  readonly onPressLocked?: () => void;
  readonly inputRef?: Ref<ComponentRef<typeof RNTextInput>>;
  /** Teto de caracteres do campo (a busca do servidor recusa acima de 100 com `400 invalid_body`). */
  readonly maxLength?: number;
}

export interface RouteInputCardProps {
  readonly origin: RouteFieldProps;
  readonly destination: RouteFieldProps;
  readonly onSwap: () => void;
  readonly testID?: string;
}

/**
 * Cartão único de origem+destino (C-07/C-17 e pedido local da ficha P04, §4: "componente local
 * RouteInputCard"). Marcadores: os mesmos três ícones do mapa (`RouteMarkerIcon`/`RideMapMarker`) —
 * pessoa na origem, bandeira no destino (docs/visual-seis-regras.md, "o que não pode se perder",
 * 31/12/2026: nunca mais ponto, alfinete ou outro desenho).
 *
 * Não reaproveita `InputCore`/`TextInput` de propósito: aqueles têm rótulo próprio + 52pt de
 * campo cada um (dois blocos separados), e a ficha pede UM cartão com os dois campos dentro,
 * ligados por uma linha + botão de trocar — um arranjo visual que o campo genérico não cobre.
 */
export const RouteInputCard = memo(function RouteInputCard({ origin, destination, onSwap, testID }: RouteInputCardProps) {
  const { focusVisible: swapFocusVisible, focusProps: swapFocusProps } = useKeyboardFocusRing();

  return (
    <View style={styles.card} testID={testID}>
      <RouteFieldRow
        {...origin}
        icon={<RouteMarkerIcon kind="passenger" size={16} />}
        accessibilityLabel={origin.editable === false ? 'Origem: sua localização atual. Tocar para alterar' : 'Origem'}
        testID={testID ? `${testID}-origin` : undefined}
      />

      <View style={styles.connectorRow}>
        <View style={styles.connectorColumn}>
          <View style={styles.connectorLine} />
        </View>
        <Pressable
          {...swapFocusProps}
          onPress={onSwap}
          accessibilityRole="button"
          accessibilityLabel="Trocar origem e destino"
          hitSlop={8}
          style={[styles.swapButton, swapFocusVisible && FOCUS_RING]}
        >
          <ArrowUpDown size={16} color={theme.role.textSecondary} strokeWidth={1.75} />
        </Pressable>
      </View>

      <RouteFieldRow
        {...destination}
        icon={<RouteMarkerIcon kind="destination" size={16} />}
        accessibilityLabel="Destino"
        testID={testID ? `${testID}-destination` : undefined}
      />
    </View>
  );
});

function RouteFieldRow({
  value,
  placeholder,
  onChangeText,
  onFocus,
  editable = true,
  onPressLocked,
  inputRef,
  maxLength,
  icon,
  accessibilityLabel,
  testID,
}: RouteFieldProps & { readonly icon: ReactNode; readonly accessibilityLabel: string; readonly testID?: string | undefined }) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const { lines } = useLargeText();

  if (!editable) {
    return (
      <Pressable
        {...focusProps}
        onPress={onPressLocked}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={[styles.row, focusVisible && FOCUS_RING]}
        testID={testID}
      >
        <View style={styles.iconBox}>{icon}</View>
        {/* Sem texto fixo "Tocar para alterar" ao lado (bug_flex_fixo_espreme_texto_flex1_vizinho
            da memória: um irmão de largura fixa cortava "Sua localização atual" a partir de
            360pt). Um chevron (ícone pequeno, não encolhe) já é o sinal de toque; o rótulo fica
            com a largura inteira do cartão. */}
        <Text style={styles.lockedText} numberOfLines={lines(1)}>
          {value}
        </Text>
        <ChevronRight size={18} color={theme.role.textMuted} strokeWidth={1.75} />
      </Pressable>
    );
  }

  return <EditableRow {...{ value, placeholder, onChangeText, onFocus, inputRef, maxLength, icon, accessibilityLabel, testID }} />;
}

/**
 * Campo de texto de verdade (separado do `locked`/ramo acima para isolar o `useState` de foco —
 * ele só existe enquanto o campo é editável). Dois destaques de foco, acumulados: o fundo muda
 * para `role.input` em QUALQUER foco (mouse ou teclado, já existia), e agora soma-se um anel por
 * FORA (`FOCUS_RING`, mesma receita do `ButtonCore`/`ConsentCheckbox`) — o fundo sozinho media
 * 1,21:1 de contraste contra o cartão (mínimo 3:1, achado da Íris, G-22): quem navega por teclado
 * não via onde estava. Medido depois da correção (Chromium, `outline rgb(255,204,0)` contra
 * `rgb(17,27,42)`): 11,44:1. Usamos `useKeyboardFocusRing`/`isFocusVisibleEvent` como em todo o
 * resto do DS, mas em CAMPO DE TEXTO o próprio navegador casa `:focus-visible` também no clique do
 * mouse (não só Tab) — ao contrário de botão/cartão, onde só teclado acende; aqui é esperado e
 * bom (mesma lógica do destaque de fundo, que já era "qualquer foco"). O anel é aplicado no `View`
 * em volta, não no `<input>` (que recebe o foco real) — `isFocusVisibleEvent` olha o próprio alvo
 * do evento, não depende de quem desenha o anel. O vão de 2pt fica dentro do padding negativo da
 * linha (mesma geometria do `FOCUS_RING` do campo bloqueado acima), sem cortar nas bordas do cartão.
 */
function EditableRow({
  value,
  placeholder,
  onChangeText,
  onFocus,
  inputRef,
  maxLength,
  icon,
  accessibilityLabel,
  testID,
}: Pick<RouteFieldProps, 'value' | 'placeholder' | 'onChangeText' | 'onFocus'> & {
  readonly inputRef?: RouteFieldProps['inputRef'] | undefined;
  readonly maxLength?: number | undefined;
  readonly icon: ReactNode;
  readonly accessibilityLabel: string;
  readonly testID?: string | undefined;
}) {
  const [focused, setFocused] = useState(false);
  const fieldRef = useRef<ComponentRef<typeof RNTextInput>>(null);
  useImperativeHandle(inputRef, () => fieldRef.current!, []);
  const { focusVisible: clearFocusVisible, focusProps: clearFocusProps } = useKeyboardFocusRing();
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  return (
    <View style={[styles.row, focused && styles.rowFocused, focusVisible && FOCUS_RING]}>
      <View style={styles.iconBox}>{icon}</View>
      <RNTextInput
        ref={fieldRef}
        value={value}
        onChangeText={onChangeText}
        onFocus={(event) => {
          setFocused(true);
          focusProps.onFocus?.(event);
          onFocus();
        }}
        onBlur={() => {
          setFocused(false);
          focusProps.onBlur?.();
        }}
        placeholder={placeholder}
        {...(maxLength !== undefined ? { maxLength } : {})}
        placeholderTextColor={theme.role.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, WEB_NO_INNER_OUTLINE]}
        accessibilityLabel={accessibilityLabel}
        testID={testID}
      />
      {value.length > 0 ? (
        <Pressable
          {...clearFocusProps}
          onPress={() => {
            onChangeText('');
            // Quem apaga vai escrever outro lugar: o teclado já abre neste campo.
            fieldRef.current?.focus();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Apagar ${accessibilityLabel.toLowerCase()}`}
          style={[styles.clearButton, clearFocusVisible && FOCUS_RING]}
          testID={testID ? `${testID}-clear` : undefined}
        >
          <View style={styles.clearDisc}>
            <X size={14} color={theme.role.textPrimary} strokeWidth={2.25} />
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

// Dentro do cartão: anel por FORA, sem cortar nas bordas do cartão (as linhas não têm padding próprio).
const CARD_INSET = theme.spacing['1'];
// Canto concêntrico ao do cartão: o destaque do campo fica dentro dele, sem quina para fora.
const ROW_RADIUS = theme.radius.xxl - CARD_INSET;
const FOCUS_RING = focusRingStyle('outside', ROW_RADIUS);

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.role.surface,
    borderRadius: theme.radius.xxl,
    paddingHorizontal: theme.spacing['3'],
    paddingVertical: CARD_INSET,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['3'],
    minHeight: 52,
    // Fundo SEMPRE definido: no Android, o fundo que só aparece ao focar nasce sem o raio, com cantos retos.
    backgroundColor: theme.role.surface,
    borderRadius: ROW_RADIUS,
    marginHorizontal: -theme.spacing['2'],
    paddingHorizontal: theme.spacing['2'],
  },
  rowFocused: { backgroundColor: theme.role.input },
  iconBox: { width: 24, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    minWidth: 0,
    alignSelf: 'stretch',
    color: theme.role.textPrimary,
    ...textStyle('regular', 'body'),
  },
  lockedText: { flex: 1, color: theme.role.textPrimary, ...textStyle('medium', 'body') },
  // Alvo de 44 pt alinhado à borda do cartão; o disco visível é menor.
  clearButton: { width: theme.layout.touchTarget, height: theme.layout.touchTarget, marginRight: -theme.spacing['2'], alignItems: 'center', justifyContent: 'center' },
  clearDisc: { width: 24, height: 24, borderRadius: theme.radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.borderControl },
  connectorRow: { flexDirection: 'row', alignItems: 'center', height: theme.spacing['3'] },
  connectorColumn: { width: 24, alignItems: 'center', height: '100%' },
  connectorLine: { width: 2, flex: 1, backgroundColor: theme.role.borderControl },
  swapButton: {
    marginLeft: 'auto',
    width: theme.layout.touchTarget,
    height: theme.layout.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
