import { memo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { PrimaryButton, SecondaryButton, focusRingStyle, theme, textStyle, useKeyboardFocusRing } from '@vuumbora/ui';

export interface OnlineToggleProps {
  readonly online: boolean;
  /** Entre o toque e a confirmação (sem servidor ainda, ver nota) — spinner no CTA, chave não muda. */
  readonly loading?: boolean;
  readonly onToggle: (next: boolean) => void;
}

// Anel de foco de teclado da chave — fora do alvo, raio de pílula (mesma receita do `ButtonCore`/`SegmentedControl`).
const FOCUS_RING = focusRingStyle('outside', theme.radius.pill);

/**
 * Cartão de status da Home do motorista (ficha M05 §2/§4, componente local
 * `DriverStatusCard` da ficha — mantido neste arquivo por ser a mesma peça que já
 * existia, agora reescrita). Duas regras de domínio (MOTORISTA.md) que o código
 * respeita, não só a aparência:
 * 1. "Não permitir online antes de cadastro e documentação aprovados" — a Home só
 *    monta este cartão com o cadastro APROVADO e sem documento vencido (fatia D6:
 *    `canGoOnline`, a mesma regra do servidor); antes disso o lugar é do cartão do
 *    cadastro (`VerificationStatusCard`, M04). O ramo "não aprovado" que morava aqui
 *    ("Cadastro em análise...", fixo, inalcançável) saiu: era o Q5.
 * 2. "Atualizar status com confirmação do backend; não assumir sucesso otimista" —
 *    como não há backend ainda, o pai simula a confirmação (`loading`) antes de
 *    comitar o novo estado; aqui dentro, a chave só reflete `online` quando
 *    `loading` for `false` — nunca otimista, mesmo em demonstração.
 *
 * **Dois controles para a mesma ação, de propósito:** a chave (papel `switch`,
 * exigida pela ficha §8) e o CTA abaixo ("Ficar online"/"Ficar offline", a peça
 * grande da referência) chamam o MESMO `onToggle` — a prancha mostra os dois juntos
 * (pílula na linha do título + botão cheio embaixo), e manter a chave interativa
 * evita esconder o papel de acessibilidade que a ficha pede.
 */
export const OnlineToggle = memo(function OnlineToggle({ online, loading = false, onToggle }: OnlineToggleProps) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const checked = online;

  // No web, o Pressable só trata a tecla Espaço em role `button`/`menuitem` (react-native-web, `PressResponder`):
  // `role="switch"` só alternaria com Enter, e quem usa teclado espera Espaço (mesma causa raiz do `ConsentCheckbox`).
  const spaceKeyProps =
    Platform.OS === 'web'
      ? ({
          onKeyDown: (event: { key: string; preventDefault: () => void }) => {
            if (event.key === ' ' && !loading) {
              event.preventDefault(); // não rola a página
              onToggle(!online);
            }
          },
        } as object)
      : {};

  return (
    <View style={styles.root} testID="online-toggle-card">
      <View style={styles.titleRow}>
        <Text style={styles.statusTitle} accessibilityRole="header">
          {checked ? 'Você está online' : 'Você está offline'}
        </Text>
        <Pressable
          {...spaceKeyProps}
          {...focusProps}
          onPress={() => onToggle(!online)}
          disabled={loading}
          accessibilityRole="switch"
          // `aria-checked`/`aria-busy` direto: o react-native-web não traduz `accessibilityState` para `aria-*` (o
          // `disabled` sim, via `disabled` do Pressable acima — achado da Íris em c87ac9b, "role=switch sem aria-checked").
          aria-checked={checked}
          aria-busy={loading}
          accessibilityLabel={checked ? 'Online. Toque para ficar offline' : 'Offline. Toque para ficar online'}
          style={[styles.switchPill, checked ? styles.switchOn : styles.switchOff, focusVisible && FOCUS_RING]}
        >
          <View style={[styles.switchDot, { backgroundColor: checked ? theme.role.success : theme.role.textMuted }]} />
          <View style={[styles.thumb, checked && styles.thumbOn]} />
        </Pressable>
      </View>
      <Text style={styles.apoio}>{checked ? 'Procurando corridas perto de você' : 'Fique online para receber corridas.'}</Text>
    </View>
  );
});

/** Botão principal do pé do painel: o mesmo gesto da chave, com rótulo por extenso. */
export const OnlineToggleButton = memo(function OnlineToggleButton({ online, loading = false, onToggle }: OnlineToggleProps) {
  const label = online ? 'Ficar offline' : 'Ficar online';
  const Button = online ? SecondaryButton : PrimaryButton;
  return <Button flat label={label} onPress={() => onToggle(!online)} loading={loading} accessibilityLabel={label} testID="online-toggle-cta" />;
});

const styles = StyleSheet.create({
  root: { gap: theme.spacing['1'] },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing['3'] },
  statusTitle: { flex: 1, color: theme.role.textPrimary, ...textStyle('bold', 'heading'), letterSpacing: -0.4 },
  apoio: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  switchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.pill,
    borderWidth: 1.5,
    paddingHorizontal: 4,
    gap: 6,
  },
  switchOn: { backgroundColor: theme.role.ctaBackground, borderColor: theme.role.ctaBackground },
  // A bolinha muda de lado com o estado: desligada à esquerda, ligada à direita.
  switchOff: { flexDirection: 'row-reverse', backgroundColor: theme.role.surfaceElevated, borderColor: theme.role.borderControl },
  switchDot: { width: 8, height: 8, borderRadius: 4, marginHorizontal: 5 },
  thumb: { width: 24, height: 24, borderRadius: 12, backgroundColor: theme.role.textSecondary },
  thumbOn: { backgroundColor: theme.role.ctaText },
});
