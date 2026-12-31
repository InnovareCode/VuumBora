import { memo, useState, type Ref } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput as RNTextInput, View } from 'react-native';
import { theme, textStyle, glyphStyle, tabularNums, type TextInputHandle } from '@vuumbora/ui';

export interface PickupCodeFieldProps {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  /** Quantidade de dígitos do código de embarque (M08: 4). */
  readonly length?: number;
  readonly disabled?: boolean;
  readonly error?: boolean;
  readonly errorMessage?: string;
  readonly helperText?: string;
  readonly inputRef?: Ref<TextInputHandle>;
  readonly onSubmitEditing?: () => void;
  readonly testID?: string;
}

const DEFAULT_LENGTH = 4;
const WEB_NO_INNER_OUTLINE = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null;

/**
 * O código de embarque como DESTAQUE da tela (docs/visual-seis-regras.md §1/"número de cada tela": "Embarque →
 * código digitado"), cada dígito em `hero` (48) — não mais o `CodeInput` de uma linha só, pequeno demais para
 * mandar na tela e deixando um vazio entre a foto do passageiro e o cartão de endereços. Os dígitos são só
 * visuais (`accessibilityElementsHidden`/`importantForAccessibility="no-hide-descendants"`, mesmo par do
 * `ToggleSwitch`): quem lê por leitor de tela ou navega por teclado usa o `<TextInput>` de verdade por baixo —
 * um controle só, nunca dois anunciando o mesmo código.
 */
export const PickupCodeField = memo(function PickupCodeField({
  value,
  onChangeText,
  length = DEFAULT_LENGTH,
  disabled = false,
  error = false,
  errorMessage,
  helperText,
  inputRef,
  onSubmitEditing,
  testID,
}: PickupCodeFieldProps) {
  const [focused, setFocused] = useState(false);
  const editable = !disabled;
  const highlighted = error || focused;
  const borderColor = error ? theme.role.dangerFill : focused ? theme.role.ctaBackground : theme.role.edgeBottom;

  const digits = value.padEnd(length, ' ').slice(0, length).split('');

  function handleChange(text: string) {
    onChangeText(text.replace(/\D/g, '').slice(0, length));
  }

  return (
    <View style={styles.wrapper} testID={testID}>
      <Pressable
        onPress={() => (inputRef as { current?: TextInputHandle | null } | undefined)?.current?.focus()}
        style={[
          styles.field,
          { borderColor, backgroundColor: disabled ? theme.role.surfaceElevated : theme.role.input, borderWidth: highlighted ? 2 : 1 },
        ]}
        accessible={false} // sem parar aqui no teclado/leitor de tela: o único controle acessível é o TextInput abaixo
      >
        {/* Só visual — o leitor de tela nunca chega aqui, só ao `TextInput` (controle único, sem anunciar o código duas vezes).
            Cada dígito é uma peça PRÓPRIA (não uma `HeroMetric` só, com o código inteiro espaçado por caracteres): medido a
            200% (`docs/visual-seis-regras.md`, "letra do sistema em 200%"), uma string só quebrava no meio, deixando um
            dígito sozinho numa 2ª linha torto. Em `flexWrap`, 4 peças iguais sempre quebram em pares, nunca 3+1. */}
        <View style={styles.heroWrap} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={testID ? `${testID}-valor` : undefined}>
          <Text style={styles.heroLabel}>Código de embarque</Text>
          <View style={styles.digitsRow}>
            {digits.map((char, index) => (
              // eslint-disable-next-line react/no-array-index-key -- posição FIXA (0..length-1), nunca reordena.
              <Text key={index} style={[styles.digit, tabularNums]}>
                {char === ' ' ? '-' : char}
              </Text>
            ))}
          </View>
        </View>
        <RNTextInput
          ref={inputRef}
          value={value}
          onChangeText={handleChange}
          placeholder=""
          editable={editable}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          autoCorrect={false}
          maxLength={length}
          returnKeyType="done"
          onSubmitEditing={onSubmitEditing}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          accessibilityLabel="Código de embarque"
          accessibilityState={{ disabled: !editable }}
          aria-invalid={error}
          style={[styles.hiddenInput, WEB_NO_INNER_OUTLINE]}
          testID={testID ? `${testID}-input` : undefined}
        />
      </Pressable>
      {error && errorMessage ? (
        <View style={styles.helperRow} accessibilityRole="alert">
          <Text style={styles.errorGlyph}>✕</Text>
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      ) : helperText ? (
        <Text style={styles.helperText}>{helperText}</Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: { width: '100%', gap: theme.spacing['1'] },
  field: {
    borderRadius: theme.radius.lg,
    paddingHorizontal: theme.spacing['4'],
    paddingVertical: theme.spacing['4'],
    alignItems: 'center',
  },
  // Captura o toque/teclado de verdade; invisível — os dígitos grandes já aparecem acima. `top`/`left` explícitos:
  // `position: 'absolute'` sem os 4 lados não garante cobrir o cartão inteiro em todo motor do RN.
  hiddenInput: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0 },
  heroWrap: { alignItems: 'center' },
  heroLabel: { color: theme.role.textSecondary, textAlign: 'center', ...textStyle('medium', 'caption') },
  // `flexWrap`: a 200% (ou 4 dígitos num aparelho de 320px) os 4 quebram em PARES (2+2), nunca um
  // sozinho numa 2ª linha torto — ao contrário de uma única `Text` com o código inteiro espaçado.
  digitsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginTop: theme.spacing['2'],
    columnGap: theme.spacing['4'],
    rowGap: theme.spacing['2'],
  },
  digit: { minWidth: 32, textAlign: 'center', color: theme.role.textPrimary, ...textStyle('bold', 'hero') },
  helperRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['1'] },
  errorGlyph: { color: theme.role.danger, ...glyphStyle(theme.typography.weight.bold, 'small') },
  errorText: { color: theme.role.danger, ...textStyle('regular', 'small'), flexShrink: 1 },
  helperText: { color: theme.role.textMuted, ...textStyle('regular', 'small') },
});
